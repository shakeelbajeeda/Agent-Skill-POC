const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const Conversation = require('../models/Conversation');
const Task = require('../models/Task');
const FlyManager = require('../lib/FlyManager');
const taskBus = require('../lib/taskBus');
const { selectSkill } = require('../lib/llmHandler');

function isMachineExecutionIntent(text = '') {
    const raw = String(text || '').trim();
    if (!raw) return false;
    const lowered = raw.toLowerCase();

    // Explicit command blocks or shell-like single-line commands.
    if (/```(?:bash|sh|shell)?[\s\S]*```/i.test(raw)) return true;
    if (/^(\$|sudo\s+|apt(-get)?\s+|npm\s+|pnpm\s+|yarn\s+|pip3?\s+|python3?\s+|node\s+|curl\s+|wget\s+|git\s+)/i.test(raw)) return true;

    // Natural-language install/run intent.
    if (/\b(install|setup|set up|run|execute)\b/.test(lowered)) return true;
    if (/\b(package|dependency|dependencies|library|tool|cli)\b/.test(lowered)) return true;

    return false;
}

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

// Configure multer for temporary storage
const upload = multer({ dest: 'uploads/temp/' });

// Ensure upload directories exist
const ensureDir = (dir) => {
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
};
ensureDir('uploads/temp/');
ensureDir('uploads/tasks/');

// POST /api/chat - Send a message (triggering remote machine task)
router.post('/', upload.array('files'), async (req, res) => {
    let { message, conversationId, agentId } = req.body;
    const userId = req.user.userId;
    const files = req.files || [];

    // Allow file-only requests by providing a default instruction.
    if ((!message || !message.trim()) && files.length === 0) {
        return res.status(400).json({ error: 'Message or file is required' });
    }
    if (!message || !message.trim()) {
        message = 'Please analyze the attached file(s).';
    }

    try {
        // Find or create conversation
        let conversation;
        if (conversationId) {
            conversation = await Conversation.findOne({ _id: conversationId, userId });
            if (!conversation) return res.status(404).json({ error: 'Conversation not found' });
        } else {
            conversation = new Conversation({ userId });
        }

        // Save user message
        conversation.messages.push({ role: 'user', content: message });
        await conversation.save();

        const history = conversation.messages.slice(-10).map(m => ({ role: m.role, content: m.content }));
        const uploadedNames = files.map(f => f.originalname).filter(Boolean);
        const messageWithFileContext = uploadedNames.length > 0
            ? `${message}\n\n<uploaded_files>\n${uploadedNames.map(n => `- ${n}`).join('\n')}\n</uploaded_files>\n\nFiles are available in /workspace/uploads/.`
            : message;

        // 🧠 Brain: First check if any skill is needed
        console.log(`[Chat] Pre-selecting skill for user ${userId} (Agent: ${agentId || 'default'})...`);
        const { skillUsed, reply } = await selectSkill(userId, messageWithFileContext, history, agentId);

        // Prepare NDJSON stream (do it early)
        res.setHeader('Content-Type', 'application/x-ndjson');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');

        const writeEvent = (type, data, chunk = '') => {
            res.write(JSON.stringify({ type, data, chunk }) + '\n');
        };

        if (!skillUsed) {
            if (!isMachineExecutionIntent(messageWithFileContext)) {
                console.log(`[Chat] No skill needed. Responding directly.`);
                conversation.messages.push({ role: 'assistant', content: reply });
                await conversation.save();
                writeEvent('done', { reply, skillUsed: null, conversationId: conversation._id });
                return res.end();
            }
            // Force sandbox execution path for explicit command/install requests.
            console.log(`[Chat] No skill selected, but machine execution intent detected. Using machine-shell fallback.`);
            writeEvent('progress', ['No matching skill found. Running request directly on your machine sandbox...']);
        }

        const finalSkillUsed = skillUsed || '__machine_shell__';
        const finalInitialReply = skillUsed
            ? reply
            : `<thought>
<title>Preparing Command Execution</title>
<description>I will execute your requested command or installation directly inside your machine sandbox and report the result.</description>
</thought>
<execute_command>echo "Preparing sandbox execution..."</execute_command>`;

        // Send skill detection event to the frontend immediately
        writeEvent('skill', { skillUsed: finalSkillUsed });

        // Create Task with pre-selected skill and specific persona
        const task = new Task({
            userId,
            agentId: agentId || null,
            conversationId: conversation._id,
            message: messageWithFileContext,
            selectedSkill: finalSkillUsed,
            initialReply: finalInitialReply,
            history,
            steps: [{
                thought: parseThought(finalInitialReply).title,
                thoughtObj: parseThought(finalInitialReply),
                command: '',
                output: '',
                status: 'success'
            }]
        });

        // 📁 Handle Uploaded Files: Move from temp to task-specific dir
        if (files.length > 0) {
            const taskUploadDir = path.join('uploads/tasks', task._id.toString());
            ensureDir(taskUploadDir);

            for (const file of files) {
                const targetPath = path.join(taskUploadDir, file.originalname);
                fs.renameSync(file.path, targetPath);
                task.uploadedFiles.push({
                    name: file.originalname,
                    originalName: file.originalname,
                    path: targetPath
                });
            }
        }

        await task.save();

        // Emit the initial thought that led to skill selection
        const initialThought = parseThought(finalInitialReply);
        writeEvent('thought-step', { ...initialThought, taskId: task._id });

        writeEvent('progress', ['Initializing your personal Fly.io machine...']);
        writeEvent('progress', ['Creating your machine and warming it up (first run can take a bit longer)...']);

        // Start listening for task updates
        const onTaskUpdate = (event) => {
            if (event.taskId.toString() !== task._id.toString()) return;

            const { type, data } = event;
            if (type === 'status') {
                writeEvent('progress', [data]);
            } else if (type === 'skill') {
                writeEvent('progress', [`Selected skill: ${data}`]);
            } else if (type === 'thought') {
                // Emit structured thought step for the new Manus-style UI
                writeEvent('thought-step', { ...data, taskId: event.taskId });
                
                // Also stream the command itself to the terminal for visibility
                if (data.command) {
                    writeEvent('output', {}, `\n\n$ ${data.command}\n`);
                }
            } else if (type === 'output-chunk') {
                writeEvent('output', {}, data.chunk);
            } else if (type === 'step-result') {
                writeEvent('progress', [`Command finished: ${data.command}`]);
            } else if (type === 'artifact') {
                writeEvent('artifact', { ...data, taskId: event.taskId });
            } else if (type === 'done') {
                clearTimeout(taskTimeout);
                clearInterval(pingInterval);
                taskBus.removeListener('task-update', onTaskUpdate);
                writeEvent('done', { reply: data.summary || data.reply, skillUsed: finalSkillUsed, conversationId: conversation._id });
                res.end();
            } else if (type === 'error') {
                clearTimeout(taskTimeout);
                clearInterval(pingInterval);
                taskBus.removeListener('task-update', onTaskUpdate);
                writeEvent('error', data);
                res.end();
            }
        };

        taskBus.on('task-update', onTaskUpdate);

        // Keep-alive heartbeat (ngrok times out at ~60s of inactivity, browsers at ~300s)
        const pingInterval = setInterval(() => {
            writeEvent('ping', { timestamp: Date.now() });
        }, 15000);

        // Safety timeout: if no done/error event after 10 minutes, assume machine died
        const taskTimeout = setTimeout(() => {
            taskBus.removeListener('task-update', onTaskUpdate);
            clearInterval(pingInterval);
            writeEvent('error', 'Task timed out — the machine may have stopped. Please try again.');
            res.end();
        }, 10 * 60 * 1000);

        // Cleanup listener on client disconnect
        req.on('close', () => {
            clearTimeout(taskTimeout);
            clearInterval(pingInterval);
            taskBus.removeListener('task-update', onTaskUpdate);
        });

        // Trigger the machine (Stateful start)
        console.log(`[Chat] Waking machine for task ${task._id}...`);
        
        // Define a function to handle the full machine lifecycle for this task
        const executeTask = async () => {
            try {
                // 1. Get or Start the machine (without config update, so no wipe)
                const machine = await FlyManager.getOrCreateMachine(userId);
                
                // 2. Wait for Sandbox API readiness
                writeEvent('progress', ['Waiting for sandbox API to reach readiness...']);
                const isReady = await FlyManager.waitForSandboxReady(machine.id);
                if (!isReady) throw new Error('Sandbox API failed to become ready in time.');

                // 3. Handover the task to the running machine
                writeEvent('progress', ['Handing over task to persistent sandbox...']);
                await FlyManager.handoverTaskToSandbox(machine.id, userId, task._id);

                console.log(`[Chat] Machine ready and task handed over: ${task._id}`);
            } catch (err) {
                console.error('[Chat] Machine lifecycle failed:', err);
                // Backward-compatibility fallback:
                // Older sandbox images don't have /api/machine/task (handover endpoint) and return 404.
                // In that case, fall back to legacy mode where TASK_ID is injected at machine boot.
                const isHandover404 = err?.status === 404 || /status code 404/i.test(err?.message || '');
                if (isHandover404) {
                    try {
                        writeEvent('progress', ['Persistent handover endpoint not found on this machine image. Falling back to legacy task boot...']);
                        await FlyManager.getOrCreateMachine(userId, task._id);
                        writeEvent('progress', ['Legacy task boot started successfully. Continuing...']);
                        console.log(`[Chat] Fallback to legacy task boot succeeded for task ${task._id}`);
                        return;
                    } catch (fallbackErr) {
                        console.error('[Chat] Legacy fallback failed:', fallbackErr);
                        writeEvent('error', `Failed to initialize sandbox: ${fallbackErr.message}`);
                    }
                } else {
                    writeEvent('error', `Failed to initialize sandbox: ${err.message}`);
                }

                taskBus.removeListener('task-update', onTaskUpdate);
                clearTimeout(taskTimeout);
                clearInterval(pingInterval);
                res.end();
            }
        };

        executeTask();

    } catch (error) {
        console.error('[ChatRoute] Error:', error);
        res.status(500).json({ error: error.message });
    }
});

module.exports = router;
