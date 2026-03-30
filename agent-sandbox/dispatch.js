const { spawn } = require('child_process');
const { parseArgsStringToArgv } = require('string-argv');

const args = process.argv.slice(2);
let targetAgentName = "";
let message = "";

for (let i = 0; i < args.length; i++) {
    if (args[i] === '--agent' && args[i + 1]) {
        targetAgentName = args[i + 1];
        i++;
    } else if (args[i] === '--task' && args[i + 1]) {
        message = args[i + 1];
        i++;
    }
}

if (!targetAgentName || !message) {
    console.error('Usage: node /app/dispatch.js --agent "<Name>" --task "<Message>"');
    process.exit(1);
}

const SERVER_URL = process.env.AGENT_SERVER_URL;
const USER_ID = process.env.USER_ID;
const AUTH_TOKEN = process.env.SANDBOX_AUTH_TOKEN || 'local-dev-token';

if (!SERVER_URL || !USER_ID) {
    console.error('Missing AGENT_SERVER_URL or USER_ID env vars.');
    process.exit(1);
}

async function run() {
    console.log(`[Dispatch] Delegating task to Sub-Agent: ${targetAgentName}...`);

    try {
        // 1. Ask the backend to create a Task for the sub-agent
        const res = await fetch(`${SERVER_URL}/api/machine/dispatch-sub-agent`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${AUTH_TOKEN}`
            },
            body: JSON.stringify({
                targetAgentName,
                message,
                userId: USER_ID
            })
        });

        if (!res.ok) {
            const data = await res.json();
            console.error(`[Dispatch] Failed to dispatch task: ${data.error}`);
            process.exit(1);
        }

        const data = await res.json();
        const taskId = data.taskId;
        console.log(`[Dispatch] Sub-Agent Task created (ID: ${taskId}). Spawning child executor...`);

        // 2. Spawn a child agent-api session locally with the new TASK_ID
        const child = spawn('node', ['/app/agent-api.js'], {
            env: { ...process.env, TASK_ID: taskId },
            stdio: 'inherit'
        });

        child.on('close', (code) => {
            console.log(`[Dispatch] Sub-Agent finished with code ${code}.`);
            process.exit(code);
        });

    } catch (e) {
        console.error('[Dispatch] Fatal error:', e.message);
        process.exit(1);
    }
}

run();
