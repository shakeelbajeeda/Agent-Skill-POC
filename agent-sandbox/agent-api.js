const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const SERVER_URL = process.env.AGENT_SERVER_URL;
const TASK_ID = process.env.TASK_ID;
const AUTH_TOKEN = process.env.SANDBOX_AUTH_TOKEN || 'local-dev-token';

const WORKSPACE_DIR = '/workspace';
const IGNORE_DIRS = ['uploads', 'node_modules', '.git', '.codex', 'venv', 'skills'];
const USER_FACING_EXTENSIONS = new Set([
    '.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg',
    '.pdf', '.csv', '.tsv', '.xlsx', '.xls',
    '.txt', '.json', '.xml', '.yaml', '.yml',
    '.docx', '.pptx', '.zip'
]);
const CODE_EXTENSIONS = new Set([
    '.py', '.sh', '.bash', '.zsh', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx',
    '.java', '.go', '.rs', '.c', '.cpp', '.h', '.hpp', '.rb', '.php', '.swift', '.kt',
    '.sql', '.md', '.ipynb'
]);

// Snapshot of all files that existed BEFORE the task ran.
// Only files created/modified AFTER this snapshot are reported as artifacts.
const preTaskSnapshot = new Map(); // relPath -> mtime
let snapshotTaken = false;

// Track files already synced so we don't re-upload unchanged artifacts
const syncedFiles = new Map(); // relPath -> mtime
let artifactSyncEnabled = false; // enable only when user explicitly asks for files
let allowCodeArtifacts = false;  // stricter: only when user asks for code/script files

function isDangerousCommand(command = '') {
    const cmd = String(command).trim();
    if (!cmd) return false;
    const lowered = cmd.toLowerCase();

    // Hard blocks: catastrophic or host-destructive patterns.
    const dangerousPatterns = [
        /\brm\s+-rf\s+\/(\s|$)/i,
        /\brm\s+-rf\s+--no-preserve-root\b/i,
        /\bmkfs(\.\w+)?\b/i,
        /\bdd\s+if=.*\s+of=\/dev\//i,
        /\bshutdown\b/i,
        /\breboot\b/i,
        /\bhalt\b/i,
        /\bpoweroff\b/i,
        /\binit\s+0\b/i,
        /\binit\s+6\b/i,
        /:\(\)\s*\{\s*:\|:&\s*\};:/, // fork bomb
        /\bchown\s+-r\s+root\s+\/(\s|$)/i,
        /\bchmod\s+-r\s+0{2,3}\s+\/(\s|$)/i
    ];

    return dangerousPatterns.some((rx) => rx.test(lowered));
}

function isAgentBrowserCommand(command = '') {
    return /\b(?:npx\s+)?agent-browser\b/i.test(String(command));
}

function matchesAllowedCommand(command = '', allowedPrefixes = []) {
    const cmd = String(command || '').trim();
    if (!cmd) return false;
    if (!Array.isArray(allowedPrefixes) || allowedPrefixes.length === 0) return true;

    // Allow optional sudo prefix for package/system operations.
    const normalized = cmd.replace(/^sudo\s+/i, '');
    const lowered = normalized.toLowerCase();

    return allowedPrefixes.some((prefix) => {
        const p = String(prefix || '').trim().toLowerCase();
        if (!p) return false;
        return lowered === p || lowered.startsWith(`${p} `);
    });
}

function detectArtifactIntent(taskMessage = '') {
    const text = String(taskMessage || '').toLowerCase();
    const asksForFile = /\b(file|download|export|save|attachment|artifact|output file|send me|give me)\b/.test(text)
        || /\b(csv|xlsx|xls|pdf|json|xml|yaml|yml|zip|image|png|jpg|jpeg|webp|gif)\b/.test(text);
    const asksForCodeFile = /\b(code|script|source code|python file|js file|ts file|\.py|\.js|\.ts|\.sh|snippet)\b/.test(text)
        || /\b(write code|generate code|give me code)\b/.test(text);

    return {
        artifactSyncEnabled: asksForFile || asksForCodeFile,
        allowCodeArtifacts: asksForCodeFile
    };
}

function shouldSyncArtifact(file) {
    const relPath = file.relPath.replace(/\\/g, '/');
    const basename = path.basename(relPath).toLowerCase();
    const ext = path.extname(basename).toLowerCase();

    // Global gate: don't return artifacts unless user asked for them.
    if (!artifactSyncEnabled) return false;

    // Explicit opt-in: anything placed in /workspace/artifacts is treated as user-facing output.
    if (relPath.startsWith('artifacts/')) return true;

    // Never upload hidden/temp/internal metadata.
    if (basename.startsWith('.')) return false;
    if (relPath.includes('/__pycache__/') || relPath.startsWith('__pycache__/')) return false;
    if (relPath.includes('/tmp/') || relPath.startsWith('tmp/')) return false;
    if (['env.json', '_meta.json', 'skill.md', 'package-lock.json'].includes(basename)) return false;

    // Exclude code/scripts by default (internal execution helpers).
    if (CODE_EXTENSIONS.has(ext)) return allowCodeArtifacts;

    // Keep likely end-user deliverables.
    return USER_FACING_EXTENSIONS.has(ext);
}

async function getWorkspaceFiles(dir = WORKSPACE_DIR, base = '') {
    let results = [];
    const list = fs.readdirSync(dir, { withFileTypes: true });
    
    for (const entry of list) {
        const relPath = path.join(base, entry.name);
        const fullPath = path.join(dir, entry.name);
        
        if (entry.isDirectory()) {
            if (IGNORE_DIRS.includes(entry.name)) continue;
            results = results.concat(await getWorkspaceFiles(fullPath, relPath));
        } else {
            const stats = fs.statSync(fullPath);
            results.push({
                relPath,
                fullPath,
                mtime: stats.mtimeMs,
                size: stats.size
            });
        }
    }
    return results;
}

/**
 * Takes a snapshot of all currently existing workspace files.
 * Call this BEFORE the task loop so we can distinguish pre-existing
 * files (bootstrap, skills) from files the agent actually created.
 */
async function takePreTaskSnapshot() {
    const files = await getWorkspaceFiles();
    for (const file of files) {
        preTaskSnapshot.set(file.relPath, file.mtime);
    }
    snapshotTaken = true;
    console.log(`[AgentAPI] Pre-task snapshot taken: ${preTaskSnapshot.size} existing files recorded.`);
}

/**
 * Syncs only NEW or MODIFIED files created after the pre-task snapshot.
 * Skill files, bootstrap files, and any pre-existing file are excluded.
 */
async function syncArtifacts() {
    if (!snapshotTaken) return; // Safety: don't sync before snapshot
    try {
        const currentFiles = await getWorkspaceFiles();
        
        for (const file of currentFiles) {
            const preMtime = preTaskSnapshot.get(file.relPath);
            const lastSyncedMtime = syncedFiles.get(file.relPath);

            // Skip files that existed before the task started
            if (preMtime !== undefined) continue;

            // Skip if already synced and unchanged
            if (lastSyncedMtime && file.mtime <= lastSyncedMtime) continue;

            // Only sync user-facing deliverables, not internal scripts.
            if (!shouldSyncArtifact(file)) continue;

            console.log(`[AgentAPI] Syncing new artifact: ${file.relPath}...`);
            
            const boundary = `----WebKitFormBoundary${Math.random().toString(36).substring(2)}`;
            const filename = path.basename(file.relPath);
            const fileBuffer = fs.readFileSync(file.fullPath);
            
            const header = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`;
            const footer = `\r\n--${boundary}--\r\n`;
            const body = Buffer.concat([
                Buffer.from(header),
                fileBuffer,
                Buffer.from(footer)
            ]);

            const res = await fetch(`${SERVER_URL}/api/machine/task/${TASK_ID}/artifact`, {
                method: 'POST',
                headers: { 
                    'Authorization': `Bearer ${AUTH_TOKEN}`,
                    'Content-Type': `multipart/form-data; boundary=${boundary}`
                },
                body: body
            });

            if (res.ok) {
                syncedFiles.set(file.relPath, file.mtime);
                console.log(`[AgentAPI] Successfully synced artifact: ${file.relPath}`);
            } else {
                console.warn(`[AgentAPI] Failed to sync ${file.relPath}: ${await res.text()}`);
            }
        }
    } catch (err) {
        console.warn(`[AgentAPI] Sync error: ${err.message}`);
    }
}
// ... (rest of the file until runLoop remains unchanged)

if (!SERVER_URL || !TASK_ID) {
    console.error('[AgentAPI] Missing AGENT_SERVER_URL or TASK_ID. Exiting.');
    process.exit(1);
}

// NOTE: No idle timer here. sandbox.js handles idle shutdown with interactive session awareness.
// Having a second timer here caused process.exit(0) to fire mid-task, killing the machine.
function resetIdleTimer(useLongTimeout = false) {
    // No-op: idle management is handled exclusively by sandbox.js
}

async function streamOutput(chunk) {
    resetIdleTimer(true); // Command is producing output = active; keep machine alive with long timeout
    try {
        await fetch(`${SERVER_URL}/api/machine/task/${TASK_ID}/output`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${AUTH_TOKEN}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ chunk })
        });
    } catch (err) {
        console.error('[AgentAPI] Failed to stream output:', err.message);
    }
}

// Exit code for "no task / task done / unreachable" — start.sh will fall back to standby (sandbox.js) so machine stays up
const EXIT_FALLBACK_STANDBY = 2;

async function runLoop() {
    console.log(`[AgentAPI] Starting task ${TASK_ID}...`);

    // Snapshot the workspace BEFORE doing anything so we know exactly
    // which files already existed (skills, bootstrap) vs were created by the agent.
    await takePreTaskSnapshot();

    try {
        // 1. Check-in (retry a few times if Brain is temporarily unreachable)
        let startRes;
        let startData;
        const maxStartAttempts = 3;
        for (let attempt = 1; attempt <= maxStartAttempts; attempt++) {
            try {
                startRes = await fetch(`${SERVER_URL}/api/machine/task/${TASK_ID}/start`, {
                    method: 'POST',
                    headers: { 'Authorization': `Bearer ${AUTH_TOKEN}`, 'Content-Type': 'application/json' }
                });
                startData = await startRes.json();
                break;
            } catch (err) {
                console.warn(`[AgentAPI] task/start attempt ${attempt}/${maxStartAttempts} failed: ${err.message}`);
                if (attempt === maxStartAttempts) {
                    console.log('[AgentAPI] Giving up; falling back to standby mode so machine stays up.');
                    process.exit(EXIT_FALLBACK_STANDBY);
                }
                await new Promise(r => setTimeout(r, 2000 * attempt));
            }
        }

        resetIdleTimer(true); // Keep alive after start

        // Task already completed/failed or no skill → fall back to standby instead of exiting (avoids Fly "exhausted restarts")
        if (!startRes.ok) {
            console.log(`[AgentAPI] task/start returned ${startRes.status} (${startData?.error || 'unknown'}). Falling back to standby.`);
            process.exit(EXIT_FALLBACK_STANDBY);
        }
        if (startData.status === 'no_skill') {
            console.log(`[AgentAPI] No skill needed. Falling back to standby.`);
            process.exit(EXIT_FALLBACK_STANDBY);
        }

        // Enable artifact upload only if the user explicitly asked for files.
        const intent = detectArtifactIntent(startData.message);
        artifactSyncEnabled = intent.artifactSyncEnabled;
        allowCodeArtifacts = intent.allowCodeArtifacts;
        console.log(`[AgentAPI] Artifact policy: enabled=${artifactSyncEnabled}, allowCode=${allowCodeArtifacts}`);

        const skillUsed = startData.skillUsed;
        const skillPolicy = startData.skillPolicy || { enforceAllowedCommands: false, allowedCommandPrefixes: [] };
        let history = startData.history || [];
        let lastOutput = "";

        console.log(`[AgentAPI] Using skill: ${skillUsed}`);

        // 2. Fetch Task Files (if any)
        try {
            resetIdleTimer(true);
            console.log(`[AgentAPI] Fetching and extracting task files...`);
            const filesRes = await fetch(`${SERVER_URL}/api/machine/task/${TASK_ID}/files`, {
                method: 'GET',
                headers: { 'Authorization': `Bearer ${AUTH_TOKEN}` }
            });

            if (filesRes.ok) {
                const arrayBuffer = await filesRes.arrayBuffer();
                const buffer = Buffer.from(arrayBuffer);
                const tmpPath = `/tmp/task-files-${TASK_ID}.tar.gz`;
                fs.writeFileSync(tmpPath, buffer);

                // Create uploads directory and extract
                const uploadsDir = '/workspace/uploads';
                if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

                await new Promise((resolve, reject) => {
                    const { exec } = require('child_process');
                    exec(`tar -xzf ${tmpPath} -C ${uploadsDir}`, (err) => {
                        if (err) {
                            console.warn(`[AgentAPI] Failed to extract task files: ${err.message}`);
                        } else {
                            console.log(`[AgentAPI] Successfully extracted task files to ${uploadsDir}`);
                        }
                        fs.unlinkSync(tmpPath); // Cleanup
                        resolve();
                    });
                });
            }
        } catch (fileErr) {
            console.warn(`[AgentAPI] Error handling task files: ${fileErr.message}`);
        }

        // 3. ReAct Loop
        while (true) {
            resetIdleTimer(true); // Long timeout while Brain is thinking / we're working
            console.log(`[AgentAPI] Requesting next step...`);

            const stepRes = await fetch(`${SERVER_URL}/api/machine/task/${TASK_ID}/next-step`, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${AUTH_TOKEN}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ skillUsed, history, lastOutput })
            });

            const stepData = await stepRes.json();
            const { command, reply } = stepData;

            if (!command || command === '[DONE]') {
                console.log(`[AgentAPI] Task marked as [DONE].`);
                break;
            }

            console.log(`[AgentAPI] Executing: ${command}`);
            lastOutput = ""; // Reset for this command
            resetIdleTimer(true); // Fresh 20 min for this command (e.g. image generation)

            // Runtime safety rail: allow installs/setup, block only catastrophic destructive commands.
            if (isDangerousCommand(command)) {
                lastOutput = `[Blocked] Refusing to execute potentially destructive command:\n${command}\n[Exit Code: 126]`;
                await streamOutput(`${lastOutput}\n`);
                history.push({ role: 'assistant', content: reply });
                history.push({ role: 'user', content: `<terminal_output>\n${lastOutput}\n</terminal_output>` });
                continue;
            }

            // Hard skill-boundary: don't allow browser automation fallback unless
            // the selected skill is explicitly agent-browser.
            if (skillUsed !== 'agent-browser' && isAgentBrowserCommand(command)) {
                lastOutput = `[Blocked] Skill boundary violation: selected skill "${skillUsed}" cannot execute agent-browser commands.\nUse only commands that belong to the selected skill.\n[Exit Code: 126]`;
                await streamOutput(`${lastOutput}\n`);
                history.push({ role: 'assistant', content: reply });
                history.push({ role: 'user', content: `<terminal_output>\n${lastOutput}\n</terminal_output>` });
                continue;
            }

            if (skillPolicy.enforceAllowedCommands && !matchesAllowedCommand(command, skillPolicy.allowedCommandPrefixes)) {
                lastOutput = `[Blocked] Command not allowed by selected skill policy.\nSelected skill: ${skillUsed}\nAllowed command prefixes: ${(skillPolicy.allowedCommandPrefixes || []).join(', ')}\nBlocked command: ${command}\n[Exit Code: 126]`;
                await streamOutput(`${lastOutput}\n`);
                history.push({ role: 'assistant', content: reply });
                history.push({ role: 'user', content: `<terminal_output>\n${lastOutput}\n</terminal_output>` });
                continue;
            }

            await new Promise((resolve) => {
                // Ensure globally installed npm bins, skill scripts, and local bins are all in PATH
                const extendedPath = [
                    '/usr/lib/node_modules/.bin',
                    '/usr/local/bin',
                    '/workspace/node_modules/.bin',
                    process.env.PATH
                ].join(':');

                const child = spawn(command, {
                    shell: true,
                    env: { ...process.env, PATH: extendedPath }
                });

                child.stdout.on('data', (data) => {
                    const chunk = data.toString();
                    lastOutput += chunk;
                    streamOutput(chunk);
                });

                child.stderr.on('data', (data) => {
                    const chunk = data.toString();
                    lastOutput += `ERROR: ${chunk}`;
                    streamOutput(chunk);
                });

                child.on('close', (code) => {
                    lastOutput += `\n[Exit Code: ${code}]`;
                    streamOutput(`\n[Exit Code: ${code}]`);
                    resolve();
                });
            });

            history.push({ role: 'assistant', content: reply });
            history.push({ role: 'user', content: `<terminal_output>\n${lastOutput}\n</terminal_output>` });

            // Sync artifacts after each step
            resetIdleTimer(true);
            await syncArtifacts();

            // Reset lastOutput for the next command
            lastOutput = "";
        }

        // Final sync
        await syncArtifacts();

        // 3. Complete Task
        console.log(`[AgentAPI] Finalizing task...`);
        const fullTerminalOutput = history
            .filter(h => h.role === 'user' && h.content.includes('<terminal_output>'))
            .map(h => h.content)
            .join('\n');

        await fetch(`${SERVER_URL}/api/machine/task/${TASK_ID}/complete`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${AUTH_TOKEN}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                fullOutput: fullTerminalOutput,
                status: 'completed'
            })
        });

        console.log(`[AgentAPI] Task finished successfully.`);
        process.exit(0);

    } catch (err) {
        console.error(`[AgentAPI] Error in execution loop:`, err.message);

        // Report failure
        await fetch(`${SERVER_URL}/api/machine/task/${TASK_ID}/complete`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${AUTH_TOKEN}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                fullOutput: `FATAL ERROR: ${err.message}`,
                status: 'failed'
            })
        }).catch(() => { });

        process.exit(1);
    }
}

runLoop();
