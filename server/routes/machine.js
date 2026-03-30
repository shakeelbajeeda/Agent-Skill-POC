const express = require('express');
const fsSync = require('fs');
const path = require('path');
const router = express.Router();
const Task = require('../models/Task');
const User = require('../models/User');
const Agent = require('../models/Agent');
const UserSkill = require('../models/UserSkill');
const { selectSkill, generateSkillStep, summarizeTask } = require('../lib/llmHandler');
const Conversation = require('../models/Conversation');
const taskBus = require('../lib/taskBus');
const archiver = require('archiver');
const crypto = require('../lib/crypto');
const FlyManager = require('../lib/FlyManager');
const { getSkillPolicy } = require('../lib/SkillPolicy');
const multer = require('multer');

// Configure multer for temporary storage
const upload = multer({ dest: 'uploads/temp/' });

// Ensure upload directories exist
const ensureDir = (dir) => {
    if (!fsSync.existsSync(dir)) {
        fsSync.mkdirSync(dir, { recursive: true });
    }
};
ensureDir('uploads/temp/');
ensureDir('uploads/tasks/');

// AUTH_TOKEN for internal machine-to-server communication
const AUTH_TOKEN = process.env.SANDBOX_AUTH_TOKEN || 'local-dev-token';

const authMiddleware = (req, res, next) => {
    const token = req.headers['authorization'];
    if (!token || token !== `Bearer ${AUTH_TOKEN}`) {
        return res.status(401).json({ error: 'Unauthorized' });
    }
    next();
};

const parseThought = (text) => {
    if (!text) return { title: 'Thinking...', description: '' };
    
    // Trim and handle potential leading/trailing artifacts
    const cleanRaw = text.trim();
    
    const titleMatch = cleanRaw.match(/<title>\s*([\s\S]*?)\s*<\/title>/i);
    const descMatch = cleanRaw.match(/<description>\s*([\s\S]*?)\s*<\/description>/i);
    
    if (titleMatch || descMatch) {
        return {
            title: titleMatch ? titleMatch[1].trim() : 'Agent Action',
            description: descMatch ? descMatch[1].trim() : ''
        };
    }
    
    // Fallback: Strip all XML-like tags and use the first sentence as title
    const noTags = cleanRaw.replace(/<[^>]*>?/gm, '').trim();
    if (!noTags) return { title: 'Thinking...', description: '' };

    const firstLine = noTags.split('\n')[0];
    return {
        title: firstLine.length > 60 ? firstLine.substring(0, 57) + '...' : firstLine,
        description: noTags
    };
};

const emitUpdate = (taskId, type, data) => {
    taskBus.emit('task-update', { taskId, type, data });
};

async function getAgentDisabledSkills(task) {
    if (!task?.agentId) return [];
    const agent = await Agent.findById(task.agentId).select('disabledSkills');
    return Array.isArray(agent?.disabledSkills) ? agent.disabledSkills : [];
}

/**
 * GET /api/machine/sandbox-health
 * Proxied health check so the browser can verify sandbox readiness (avoids CORS).
 * Must be defined before any parametric routes (e.g. /bootstrap/:userId).
 */
router.get('/sandbox-health', async (req, res) => {
    const userId = req.user?.userId;
    if (!userId || req.user?.isMachine) {
        return res.status(401).json({ ready: false, reason: 'auth_required' });
    }
    try {
        const user = await User.findOne({ userId });
        if (!user || !user.machineId) {
            return res.json({ ready: false, reason: 'no_machine' });
        }
        const baseUrl = FlyManager.getMachineUrl(user.machineId);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4000);
        const healthRes = await fetch(`${baseUrl}/health`, {
            headers: { 'Fly-Force-Instance-Id': user.machineId },
            signal: controller.signal
        });
        clearTimeout(timer);
        res.json({ ready: healthRes.ok, machineId: user.machineId });
    } catch (err) {
        res.json({ ready: false, reason: err.message });
    }
});

/**
 * Polls the sandbox /health endpoint until it responds or timeout.
 * Confirms the sandbox Express API (and therefore ttyd/websockify) is ready.
 */
// No longer defined locally, uses FlyManager.waitForSandboxReady and FlyManager.handoverTaskToSandbox

/**
 * GET /api/machine/status
 * Returns the current machineState for a given userId (stopped, booting, etc.)
 */
router.get('/status', async (req, res) => {
    const userId = req.user.userId;

    try {
        const user = await User.findOne({ userId });
        if (!user) return res.status(404).json({ error: 'User not found' });

        let currentState = user.machineState || 'stopped';

        // Proactive sync: If DB says it's active/transitioning, verify with Fly.io
        if (['running', 'booting'].includes(currentState) && user.machineId) {
            try {
                const flyStatus = await FlyManager.getMachineStatus(user.machineId);
                const actualState = flyStatus.state;
                
                // Map Fly.io states to our UI states
                let mappedState = 'stopped';
                if (actualState === 'started' || actualState === 'starting') mappedState = 'running';
                else if (actualState === 'replacing' || actualState === 'updating' || actualState === 'preparing') mappedState = 'booting';
                
                if (currentState !== mappedState) {
                    console.log(`[StatusPolicy] Syncing stale state for ${userId}: Fly says ${actualState}, DB said ${currentState}.`);
                    currentState = mappedState;
                    user.machineState = mappedState;
                    await user.save();
                }
            } catch (err) {
                console.warn(`[StatusPolicy] Failed to check Fly status for ${userId}:`, err.message);
                // If machine is 404, it might be destroyed
                if (err.response?.status === 404) {
                    currentState = 'stopped';
                    user.machineState = 'stopped';
                    user.machineId = null;
                    await user.save();
                }
            }
        }

        const baseUrl = user.machineId ? FlyManager.getMachineUrl(user.machineId) : null;
        res.json({ 
            state: currentState,
            machineId: user.machineId,
            shellUrl: baseUrl ? `${baseUrl}:7681` : null,
            desktopUrl: baseUrl ? `${baseUrl}:6080` : null
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * POST /api/machine/start-shell
 * Starts or creates a machine, waits for sandbox readiness, and returns connection URLs.
 */
router.post('/start-shell', async (req, res) => {
    const userId = req.user.userId;
    try {
        console.log(`[MachineRoute] Shell request: starting machine for user ${userId}...`);
        const machine = await FlyManager.getOrCreateMachine(userId);

        await User.updateOne({ userId }, { machineState: 'running', machineId: machine.id });

        const baseUrl = FlyManager.getMachineUrl(machine.id);

        // Wait for services inside the container to be fully up
        const ready = await FlyManager.waitForSandboxReady(machine.id);
        if (ready) {
            // Ensure /workspace is hydrated even when user opens terminal/desktop
            // without triggering chat task handover.
            await FlyManager.provisionSandboxWorkspace(machine.id, userId);
        }

        res.json({ 
            status: 'ok', 
            machineId: machine.id,
            state: 'running',
            ready,
            shellUrl: `${baseUrl}:7681`,
            desktopUrl: `${baseUrl}:6080`
        });
    } catch (err) {
        console.error('[MachineRoute] Shell Start Error:', err);
        res.status(500).json({ error: err.message });
    }
});

/**
 * GET /api/machine/bootstrap/:userId
 * Bundles user skills, agent, and env vars into a tarball for the machine.
 */
router.get('/bootstrap/:userId', authMiddleware, async (req, res) => {
    const { userId } = req.params;
    console.log(`[MachineRoute] Received bootstrap request for user: ${userId}`);

    try {
        const user = await User.findOne({ userId }).populate('agentId');
        if (!user) {
            console.error(`[MachineRoute] User not found for ID: ${userId}`);
            return res.status(404).json({ error: 'User not found' });
        }

        const allSkills = await UserSkill.find({ userId, enabled: true });
        const agent = user.agentId;
        const disabledSkills = agent && agent.disabledSkills ? agent.disabledSkills : [];
        const skills = allSkills.filter(s => !disabledSkills.includes(s.name));

        // Create archive
        const archive = archiver('tar', { gzip: true });

        // Set response headers
        res.setHeader('Content-Type', 'application/x-tar');
        res.setHeader('Content-Disposition', `attachment; filename="bootstrap-${userId}.tar.gz"`);
        archive.pipe(res);

        // 1. Injected Environment Variables
        const decryptedEnv = user.encryptedEnvVars ? crypto.decrypt(user.encryptedEnvVars) : null;
        const envVars = {
            ...Object.fromEntries(user.envVars || new Map()),
            ...(decryptedEnv ? JSON.parse(decryptedEnv) : {})
        };
        archive.append(JSON.stringify(envVars, null, 2), { name: 'env.json' });

        // 2. Agent Files
        if (agent && agent.files) {
            for (const [filename, content] of Object.entries(agent.files)) {
                if (content) {
                    archive.append(content, { name: `agent/${filename}` });
                }
            }
        }

        // 3. User Skills (Prioritize Filesystem if localPath exists)
        for (const skill of skills) {
            const skillDir = skill.localPath;
            if (skillDir && fsSync.existsSync(skillDir)) {
                console.log(`[Bootstrap] Bundling ${skill.name} from disk: ${skillDir}`);
                const addDirToArchive = (dir, relBase = '') => {
                    const entries = fsSync.readdirSync(dir, { withFileTypes: true });
                    for (const entry of entries) {
                        const fullPath = path.join(dir, entry.name);
                        const relPath = path.join(relBase, entry.name);
                        if (entry.isDirectory()) {
                            addDirToArchive(fullPath, relPath);
                        } else {
                            archive.append(fsSync.createReadStream(fullPath), { name: `skills/${skill.name}/${relPath}` });
                        }
                    }
                };
                addDirToArchive(skillDir);
            } else if (skill.rawFiles) {
                console.log(`[Bootstrap] Fallback: Bundling ${skill.name} from Database...`);
                // skill.rawFiles is a Map or Object (Mixed)
                const files = skill.rawFiles instanceof Map ? Object.fromEntries(skill.rawFiles) : skill.rawFiles;
                for (const [relPath, content] of Object.entries(files)) {
                    archive.append(content, { name: `skills/${skill.name}/${relPath}` });
                }
            }
        }

        archive.finalize();
        console.log(`[Bootstrap] Bundled ${skills.length} skills and agent for user ${userId}`);
    } catch (err) {
        console.error('[Bootstrap] Error:', err);
        res.status(500).json({ error: err.message });
    }
});

/**
 * GET /api/machine/task/:taskId/files
 * Bundles all files uploaded for a specific task into a tarball.
 */
router.get('/task/:taskId/files', authMiddleware, async (req, res) => {
    const { taskId } = req.params;

    try {
        const task = await Task.findById(taskId);
        if (!task) return res.status(404).json({ error: 'Task not found' });

        const taskUploadDir = path.join('uploads/tasks', taskId);
        if (!fsSync.existsSync(taskUploadDir)) {
            // Return empty archive if no files uploaded
            const archive = archiver('tar', { gzip: true });
            res.setHeader('Content-Type', 'application/x-tar');
            archive.pipe(res);
            return archive.finalize();
        }

        const archive = archiver('tar', { gzip: true });
        res.setHeader('Content-Type', 'application/x-tar');
        res.setHeader('Content-Disposition', `attachment; filename="task-files-${taskId}.tar.gz"`);
        archive.pipe(res);

        // Add all files from the task's upload directory
        const entries = fsSync.readdirSync(taskUploadDir, { withFileTypes: true });
        for (const entry of entries) {
            if (entry.isFile()) {
                const fullPath = path.join(taskUploadDir, entry.name);
                archive.append(fsSync.createReadStream(fullPath), { name: entry.name });
            }
        }

        archive.finalize();
        console.log(`[MachineRoute] Bundled uploaded files for task ${taskId}`);
    } catch (err) {
        console.error('[MachineRoute] Files Bundle Error:', err);
        res.status(500).json({ error: err.message });
    }
});

/**
 * POST /api/machine/task/:taskId/output
 * Receives a real-time chunk of command output and emits it to the TaskBus.
 */
router.post('/task/:taskId/output', authMiddleware, async (req, res) => {
    const { taskId } = req.params;
    const { chunk } = req.body;

    emitUpdate(taskId, 'output-chunk', { chunk });
    res.json({ status: 'ok' });
});

/**
 * POST /api/machine/task/:taskId/artifact
 * Receives a generated file from the sandbox and saves it as a task artifact.
 */
router.post('/task/:taskId/artifact', authMiddleware, upload.single('file'), async (req, res) => {
    const { taskId } = req.params;
    const file = req.file;

    if (!file) {
        return res.status(400).json({ error: 'No file uploaded' });
    }

    try {
        const task = await Task.findById(taskId);
        if (!task) return res.status(404).json({ error: 'Task not found' });

        const artifactsDir = path.join('uploads/tasks', taskId, 'artifacts');
        ensureDir(artifactsDir);

        const targetPath = path.join(artifactsDir, file.originalname);
        fsSync.renameSync(file.path, targetPath);

        const artifact = {
            name: file.originalname,
            originalName: file.originalname,
            path: targetPath,
            contentType: file.mimetype
        };

        task.artifacts.push(artifact);
        await task.save();

        console.log(`[MachineRoute] Saved artifact ${file.originalname} for task ${taskId}`);
        
        // Notify the frontend via task bus
        emitUpdate(taskId, 'artifact', artifact);

        res.json({ status: 'ok', artifact });
    } catch (err) {
        console.error('[MachineRoute] Artifact Upload Error:', err);
        res.status(500).json({ error: err.message });
    }
});

/**
 * GET /api/machine/artifact/:filename
 * Serves a generated artifact file.
 */
router.get('/artifact/:filename', async (req, res) => {
    const { filename } = req.params;
    const { taskId, download, filePath } = req.query;

    let targetPath;
    // Allow explicitly passing the known file path from the artifact object
    if (filePath && filePath.startsWith('uploads/tasks/')) {
        targetPath = filePath;
    } else if (taskId && taskId !== 'undefined') {
        targetPath = path.join('uploads/tasks', taskId, 'artifacts', filename);
    } else {
        return res.status(400).json({ error: 'taskId or filePath is required' });
    }

    if (!fsSync.existsSync(targetPath)) {
        return res.status(404).json({ error: 'Artifact not found at path: ' + targetPath });
    }

    if (download === 'true') {
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    }

    res.sendFile(path.resolve(targetPath));
});

/**
 * POST /api/machine/shutdown
 * Called by the machine when it hits its idle timeout.
 */
router.post('/shutdown', authMiddleware, async (req, res) => {
    const { taskId, userId } = req.body;
    try {
        if (userId) {
            const user = await User.findOne({ userId });
            if (user?.machineId) {
                const suspended = await FlyManager.suspendMachine(user.machineId);
                if (suspended) {
                    console.log(`[Machine] User ${userId} machine suspended after idle timeout.`);
                    return res.json({ status: 'ok', action: 'suspended' });
                }
            }
            await User.updateOne({ userId }, { machineState: 'stopped' });
            console.log(`[Machine] User ${userId} idle action fallback: marked stopped.`);
        } else if (taskId) {
            const task = await Task.findById(taskId);
            if (task) {
                const user = await User.findOne({ userId: task.userId });
                if (user?.machineId) {
                    const suspended = await FlyManager.suspendMachine(user.machineId);
                    if (suspended) {
                        console.log(`[Machine] Task ${taskId} machine suspended after idle timeout.`);
                        return res.json({ status: 'ok', action: 'suspended' });
                    }
                }
                await User.updateOne({ userId: task.userId }, { machineState: 'stopped' });
                console.log(`[Machine] Task ${taskId} idle action fallback: marked stopped.`);
            }
        }
        res.json({ status: 'ok', action: 'stopped' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/machine/task/:taskId/start
// Called by the machine on boot to get its initial assignment
router.post('/task/:taskId/start', authMiddleware, async (req, res) => {
    const { taskId } = req.params;
    try {
        const task = await Task.findById(taskId);
        if (!task) return res.status(404).json({ error: 'Task not found' });

        if (task.status === 'completed' || task.status === 'failed' || task.cancellationRequested) {
            console.log(`[MachineRoute] Start aborted for task ${taskId}: Already ${task.status}`);
            return res.status(400).json({ error: `Task already ${task.status}` });
        }

        task.status = 'running';

        // 1. Semantic Selection (Brain logic) - Use pre-selected skill from task if available
        let skillUsed = task.selectedSkill;
        let reply = task.initialReply;
        let skillPolicy = { allowedTools: [], allowedCommandPrefixes: [], enforceAllowedCommands: false };

        if (!skillUsed) {
            emitUpdate(taskId, 'status', 'Initializing brain and skill selection...');
            const selection = await selectSkill(task.userId, task.message, task.history, task.agentId);
            skillUsed = selection.skillUsed;
            reply = selection.reply;
        }

        if (!skillUsed) {
            task.status = 'completed';
            await task.save();
            emitUpdate(taskId, 'done', { reply });
            return res.json({ status: 'no_skill', reply });
        }

        // Hard guard: never allow a skill that is disabled for this specific agent.
        const disabledSkills = await getAgentDisabledSkills(task);
        if (disabledSkills.includes(skillUsed)) {
            task.status = 'failed';
            await task.save();
            const message = `Skill "${skillUsed}" is disabled for this agent. Enable it in Agents > Skills or choose a different skill.`;
            emitUpdate(taskId, 'error', message);
            return res.status(409).json({ error: message });
        }

        // Build per-skill execution policy (OpenClaw-style capability boundary).
        const selectedSkillDoc = await UserSkill.findOne({ userId: task.userId, name: skillUsed });
        if (selectedSkillDoc) {
            skillPolicy = getSkillPolicy(selectedSkillDoc);
        }

        // If it was pre-selected, we don't need to push to history again as it was done in chat.js?
        // Actually, Task.history is fresh for the machine, so we might need it.
        if (task.history.length === 0 || task.history[task.history.length - 1].role !== 'assistant') {
            task.history.push({ role: 'assistant', content: reply });
        }
        task.selectedSkill = skillUsed;
        await task.save();

        const thought = parseThought(reply);
        emitUpdate(taskId, 'skill', skillUsed);
        emitUpdate(taskId, 'thought', { ...thought, command: null });

        res.json({
            status: 'ok',
            skillUsed,
            skillPolicy,
            message: task.message,
            history: task.history
        });
    } catch (err) {
        console.error('[MachineRoute] Start Error:', err);
        emitUpdate(taskId, 'error', err.message);
        res.status(500).json({ error: err.message });
    }
});

// POST /api/machine/task/:taskId/next-step
// Called by the machine after executing a command to get the next one
router.post('/task/:taskId/next-step', authMiddleware, async (req, res) => {
    const { taskId } = req.params;
    const { skillUsed, history, lastOutput } = req.body;

    try {
        const task = await Task.findById(taskId);
        if (!task) return res.status(404).json({ error: 'Task not found' });
        if (task.cancellationRequested) {
            return res.status(409).json({ error: 'Task cancelled by user' });
        }

        // Re-check mid-run in case agent skill toggles changed during execution.
        const disabledSkills = await getAgentDisabledSkills(task);
        if (skillUsed && disabledSkills.includes(skillUsed)) {
            const message = `Skill "${skillUsed}" is disabled for this agent. Execution halted.`;
            task.status = 'failed';
            await task.save();
            emitUpdate(taskId, 'error', message);
            return res.status(409).json({ error: message });
        }

        // Update task with the result of the last command
        if (lastOutput !== undefined && lastOutput !== null) {
            if (task.steps.length > 0) {
                task.steps[task.steps.length - 1].output = lastOutput;
                // Since this was pending, we can optionally mark it success now
                task.steps[task.steps.length - 1].status = 'success';
            }
            emitUpdate(taskId, 'step-result', { command: task.steps[task.steps.length - 1]?.command || '' });
        }

        emitUpdate(taskId, 'status', 'Agent is thinking...');

        // 2. Generate Next Step (Brain logic)
        const assistantReply = await generateSkillStep(task.userId, skillUsed, task.message, history, task.agentId);

        task.history = history;
        task.history.push({ role: 'assistant', content: assistantReply });
        await task.save();

        const commandMatch = assistantReply.match(/<execute_command>([\s\S]*?)<\/execute_command>/);
        const command = commandMatch ? commandMatch[1].trim() : null;

        const thought = parseThought(assistantReply);
        emitUpdate(taskId, 'thought', { ...thought, command });

        task.steps.push({
            thought: thought.title,
            thoughtObj: thought,
            command: command || '',
            output: '',
            status: command === '[DONE]' ? 'success' : 'pending'
        });

        await task.save();

        res.json({
            status: 'ok',
            reply: assistantReply,
            command: command
        });
    } catch (err) {
        console.error('[MachineRoute] NextStep Error:', err);
        emitUpdate(taskId, 'error', err.message);
        res.status(500).json({ error: err.message });
    }
});

// POST /api/machine/task/:taskId/complete
// Called by the machine when it finishes or fails
router.post('/task/:taskId/complete', authMiddleware, async (req, res) => {
    const { taskId } = req.params;
    const { fullOutput, status } = req.body;

    try {
        const task = await Task.findById(taskId).populate('conversationId');
        if (!task) return res.status(404).json({ error: 'Task not found' });
        if (task.cancellationRequested) {
            return res.json({ status: 'cancelled', ignored: true });
        }

        task.status = status || 'completed';
        emitUpdate(taskId, 'status', 'Finalizing and summarizing output...');

        // 3. Summarize (Brain logic)
        const summary = await summarizeTask(task.userId, task.message, fullOutput, task.history, task.agentId);

        // Save to conversation
        if (task.conversationId) {
            // Re-fetch conversation to ensure we have latest messages
            const convo = await Conversation.findById(task.conversationId);
            if (convo) {
                convo.messages.push({
                    role: 'assistant',
                    content: summary,
                    skillUsed: task.selectedSkill,
                    agentSteps: task.steps.map(s => ({
                        title: s.thoughtObj?.title || s.thought,
                        description: s.thoughtObj?.description || '',
                        command: s.command
                    })),
                    streamOutput: fullOutput,
                    artifacts: task.artifacts,
                    taskId: task._id.toString()
                });
                await convo.save();
            }
        }

        await task.save();
        emitUpdate(taskId, 'done', { summary });
        res.json({ status: 'ok', summary });
    } catch (err) {
        console.error('[MachineRoute] Complete Error:', err);
        emitUpdate(taskId, 'error', err.message);
        res.status(500).json({ error: err.message });
    }
});

// POST /api/machine/task/:taskId/cancel
// User-initiated cancellation of an active task.
router.post('/task/:taskId/cancel', async (req, res) => {
    const { taskId } = req.params;
    const userId = req.user.userId;
    try {
        const task = await Task.findOne({ _id: taskId, userId });
        if (!task) return res.status(404).json({ error: 'Task not found' });

        if (!['pending', 'running'].includes(task.status) && !task.cancellationRequested) {
            return res.json({ status: 'ok', cancelled: false, reason: `task_${task.status}` });
        }

        task.cancellationRequested = true;
        task.cancelledAt = new Date();
        task.status = 'failed';
        await task.save();

        emitUpdate(taskId, 'error', 'Task stopped by user.');

        // Best-effort kill on sandbox machine; do not fail cancellation if machine call fails.
        try {
            const user = await User.findOne({ userId });
            if (user?.machineId) {
                await FlyManager.cancelTaskOnSandbox(user.machineId, taskId);
            }
        } catch (sandboxErr) {
            console.warn(`[MachineRoute] Cancel task sandbox signal failed: ${sandboxErr.message}`);
        }

        return res.json({ status: 'ok', cancelled: true });
    } catch (err) {
        console.error('[MachineRoute] Cancel Error:', err);
        return res.status(500).json({ error: err.message });
    }
});

// POST /api/machine/dispatch-sub-agent
// Called by the agent_dispatch skill inside the sandbox to spin up a sub-agent
router.post('/dispatch-sub-agent', authMiddleware, async (req, res) => {
    const { targetAgentName, message, userId } = req.body;

    try {
        if (!targetAgentName || !message || !userId) {
            return res.status(400).json({ error: 'Missing targetAgentName, message, or userId' });
        }

        // Find the requested sub-agent persona
        // Using regex for case-insensitive exact-ish match just in case
        const regexName = new RegExp(`^${targetAgentName.trim()}$`, 'i');
        const agentMatch = await Agent.findOne({
            userId,
            'meta.name': regexName
        });

        if (!agentMatch) {
            console.log(`[MachineRoute] No sub-agent found matching "${targetAgentName}". Bootstrapping standard machine context.`);
            return res.json({ message: 'Machine active, no sub-agent specific bootstrap found' });
        }

        console.log(`[MachineRoute] Bootstrapping sub-agent: ${agentMatch.meta.name} (${agentMatch._id})`);

        // Create the tarball specifically for this sub-agent
        const tarballPath = `/tmp/subagent_${agentMatch._id}_${Date.now()}.tar.gz`;
        const archive = archiver('tar', { gzip: true });
        const output = fs.createWriteStream(tarballPath);

        archive.pipe(output);

        // Map the sub-agent's files into the archive
        // We write them to a specific /project/context/subagent location or just the main path?
        // Let's write them to /project/context so the generic sandbox script picks it up exactly the same way.
        if (agentMatch.files) {
            for (const [filename, content] of Object.entries(agentMatch.files)) {
                if (content) {
                    archive.append(content, { name: filename });
                }
            }
        }

        // Create a new Task for the sub-agent
        const task = new Task({
            userId,
            agentId: agentMatch._id,
            message,
            history: [] // Fresh history for the sub-agent's perspective
        });
        await task.save();

        res.json({
            status: 'ok',
            taskId: task._id
        });
    } catch (err) {
        console.error('[MachineRoute] Dispatch Error:', err);
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
