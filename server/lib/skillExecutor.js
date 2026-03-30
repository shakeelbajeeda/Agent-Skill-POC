const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs').promises;
const fsSync = require('fs');
const { getSkills } = require('./skillLoader');
const { parseArgsStringToArgv } = require('string-argv');
const FlyManager = require('./FlyManager');

// Track which skill directories have already had deps installed (avoid redundant installs)
const installedSkillDirs = new Set();

/**
 * Returns the raw markdown content of a skill's SKILL.md
 */
async function readSkill(skillMeta) {
    if (!skillMeta || !skillMeta.modulePath) {
        throw new Error(`Skill explicitly not installed or registered.`);
    }

    const skillMdPath = path.join(skillMeta.modulePath, 'SKILL.md');
    const data = await fs.readFile(skillMdPath, 'utf8');
    return data;
}

/**
 * Lazily install dependencies for a skill on first use.
 * Checks for requirements.txt (Python) and package.json (Node) in the skill directory,
 * then calls the sandbox's /install-deps endpoint.
 */
async function ensureSkillDeps(skillMeta, userId, onStatus) {
    const skillDir = skillMeta.modulePath;
    const skillName = skillMeta.name;

    if (installedSkillDirs.has(skillDir)) return;

    // Map local absolute path to remote sandbox path
    const projectRoot = path.resolve(__dirname, '../../');
    const relativeSkillPath = path.relative(projectRoot, skillDir);
    const remoteSkillDir = path.join('/workspace', relativeSkillPath);

    try {
        // Check locally which dependency files exist so we don't make redundant API calls
        const hasRequirements = fsSync.existsSync(path.join(skillDir, 'requirements.txt'));
        const hasPackageJson = fsSync.existsSync(path.join(skillDir, 'package.json'));
        const hasSetupSh = fsSync.existsSync(path.join(skillDir, 'setup.sh'));

        if (!hasRequirements && !hasPackageJson && !hasSetupSh) {
            installedSkillDirs.add(skillDir);
            return;
        }

        console.log(`[Executor] Configuring remote environment for skill '${skillName}' for user ${userId}...`);
        if (onStatus) onStatus(`Configuring mature environment for ${skillName}...`);

        // Get or start the user's specific Fly Machine
        const machine = await FlyManager.getOrCreateMachine(userId);
        const SANDBOX_URL = FlyManager.getMachineUrl(machine.id);
        const SANDBOX_AUTH_TOKEN = process.env.SANDBOX_AUTH_TOKEN || 'local-dev-token';

        const response = await fetch(`${SANDBOX_URL}/install-deps`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${SANDBOX_AUTH_TOKEN}`,
                'Fly-Force-Instance-Id': machine.id
            },
            body: JSON.stringify({ skillDir: remoteSkillDir })
        });

        const result = await response.json();

        if (result.status === 'ok') {
            console.log(`[Executor] ✅ Dependencies installed for '${skillName}' on machine ${machine.id}`);
        } else if (result.status === 'partial') {
            console.warn(`[Executor] ⚠️ Some dependencies failed for '${skillName}' on machine ${machine.id}:`, JSON.stringify(result.results));
        }

        installedSkillDirs.add(skillDir);
    } catch (err) {
        console.error(`[Executor] Failed to install deps for '${skillName}' on user machine: ${err.message}`);
        installedSkillDirs.add(skillDir);
    }
}

/**
 * Executes a command in the sandbox, after ensuring skill dependencies are installed.
 */
async function runCommand(commandString, skillMeta, userId, onChunk) {
    if (!skillMeta) {
        return {
            stdout: '',
            stderr: `Skill not installed or registered`,
            exitCode: 1,
            error: 'Skill not found'
        };
    }

    // Lazily install deps on first use of this skill
    await ensureSkillDeps(skillMeta, userId);

    // Map local paths to remote paths for execution
    const projectRoot = path.resolve(__dirname, '../../');
    const relativeModulePath = path.relative(projectRoot, skillMeta.modulePath);
    const remoteCwd = path.join('/workspace', relativeModulePath);

    // 1. Resolve {baseDir} if present (legacy support)
    let secureCommandString = commandString.replace(/\{baseDir\}/g, remoteCwd);

    // 2. Split into arguments
    const argsArray = parseArgsStringToArgv(secureCommandString);

    if (argsArray.length === 0) {
        return {
            stdout: '',
            stderr: 'No command provided to execute',
            exitCode: 1
        };
    }

    let command = argsArray[0];

    // If the command is a relative path like './scripts/reader.sh' or 'scripts/reader.sh',
    // resolve it to the correct path on the remote sandbox.
    if (command.startsWith('./') || command.startsWith('scripts/')) {
        command = path.join(remoteCwd, command);
    }

    // Update the command string with the resolved binary path
    secureCommandString = [command, ...argsArray.slice(1)].join(' ');

    console.log(`[Executor] Dispatching to user ${userId} machine: command="${secureCommandString}"`);

    try {
        // Get or start the user's specific Fly Machine
        const machine = await FlyManager.getOrCreateMachine(userId);
        const SANDBOX_URL = FlyManager.getMachineUrl(machine.id);
        const SANDBOX_AUTH_TOKEN = process.env.SANDBOX_AUTH_TOKEN || 'local-dev-token';

        const response = await fetch(`${SANDBOX_URL}/execute`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${SANDBOX_AUTH_TOKEN}`,
                'Fly-Force-Instance-Id': machine.id
            },
            body: JSON.stringify({
                command: secureCommandString,
                cwd: remoteCwd,
                env: {
                    USER_ID: userId,
                    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
                    // Add skill directories to the PATH so scripts can be called directly
                    PATH: `${remoteCwd}:${path.join(remoteCwd, 'scripts')}:/workspace/node_modules/.bin`
                }
            })
        });

        // Read the NDJSON stream
        const reader = response.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let done = false;
        let buffer = '';

        let fullStdout = '';
        let fullStderr = '';
        let finalExitCode = 1;
        let finalError = null;

        while (!done) {
            const { value, done: readerDone } = await reader.read();
            done = readerDone;

            if (value) {
                buffer += decoder.decode(value, { stream: true });
                const parts = buffer.split('\n');
                buffer = parts.pop(); // Keep the last incomplete part in the buffer

                for (const part of parts) {
                    if (!part.trim()) continue;
                    try {
                        const event = JSON.parse(part);
                        if (event.type === 'stdout') {
                            fullStdout += event.data;
                            if (onChunk) onChunk(event.data);
                        } else if (event.type === 'stderr') {
                            fullStderr += event.data;
                            // Optionally send stderr to UI as well, or log it
                        } else if (event.type === 'exit') {
                            finalExitCode = event.code;
                        } else if (event.type === 'error') {
                            finalError = event.data;
                        }
                    } catch (e) {
                        console.warn('[Executor] Failed to parse sandbox chunk:', part);
                    }
                }
            }
        }

        return {
            stdout: fullStdout,
            stderr: fullStderr,
            exitCode: finalExitCode,
            error: finalError,
            executedCommand: secureCommandString
        };
    } catch (error) {
        console.error(`[Executor] Failed to reach user machine for ${userId}:`, error.message);
        return {
            stdout: '',
            stderr: `User Machine Unreachable: ${error.message}`,
            exitCode: 1,
            error: error.message,
            executedCommand: secureCommandString
        };
    }
}

module.exports = {
    readSkill,
    runCommand,
    ensureSkillDeps
};
