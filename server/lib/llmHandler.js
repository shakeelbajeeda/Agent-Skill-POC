const OpenAI = require('openai');
const User = require('../models/User');
const Agent = require('../models/Agent');
const UserSkill = require('../models/UserSkill');
const { getSkillPolicy } = require('./SkillPolicy');
const { parseAgent } = require('./AgentParser');
const crypto = require('./crypto');

const openai = new OpenAI({
    apiKey: process.env.DASHSCOPE_API_KEY,
    baseURL: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1'
});

async function buildProjectContext(activeAgent) {
    if (!activeAgent || !activeAgent.files) return "You are a helpful AI assistant equipped with Agent Skills.";
    
    const files = activeAgent.files;
    const fileKeys = Object.keys(files);
    
    if (fileKeys.length === 0) return "You are a helpful AI assistant equipped with Agent Skills.";

    let context = "You are operating under a STRICT roleplay persona. YOU MUST NEVER BREAK CHARACTER.\n\n# Project Context & Persona Identity\nThe following persona files define WHO YOU ARE and HOW YOU MUST RESPOND. Treat them as first-class workspace instructions (OpenClaw-style persona stack).\n\n";

    const byLowerName = {};
    for (const [filename, content] of Object.entries(files)) {
        byLowerName[String(filename).toLowerCase()] = content;
    }

    const ordered = [
        ['agents.md', 'AGENTS.md'],
        ['soul.md', 'SOUL.md'],
        ['identity.md', 'IDENTITY.md'],
        ['user.md', 'USER.md'],
        ['memory.md', 'MEMORY.md'],
        ['tools.md', 'TOOLS.md']
    ];

    if (byLowerName['soul.md']) {
        context += "CRITICAL: SOUL.md is your personality core. Do not answer in a generic assistant tone.\n\n";
    }

    for (const [lowerName, label] of ordered) {
        const content = byLowerName[lowerName];
        if (content) {
            context += `## ${label}\n\n${content}\n\n`;
        }
    }

    // Include any additional persona files not in the canonical stack.
    const canonical = new Set(ordered.map(([n]) => n));
    const extras = Object.entries(files)
        .filter(([filename]) => !canonical.has(String(filename).toLowerCase()))
        .sort((a, b) => a[0].localeCompare(b[0]));
    for (const [filename, content] of extras) {
        context += `## ${filename}\n\n${content}\n\n`;
    }

    return context.trim();
}

/**
 * @param {string|null} agentId - Optional specific agent ID to use
 */
async function generateSystemPrompt(userId, agentId = null) {
    const user = await User.findOne({ userId }).populate('agentId');
    const skills = await UserSkill.find({ userId, enabled: true });

    // 1. Build Project/Agent Context
    let identityContext = "";
    let activeAgent = null;

    if (agentId) {
        activeAgent = await Agent.findById(agentId);
    } else if (user && user.agentId) {
        activeAgent = user.agentId;
    }

    if (activeAgent) {
        console.log(`[generateSystemPrompt] Found agent: ${activeAgent._id}. Files: ${Object.keys(activeAgent.files || {}).join(', ')}`);
        identityContext = await buildProjectContext(activeAgent);
    } else {
        console.log(`[generateSystemPrompt] No agent found for user ${userId}. Using default.`);
        identityContext = "You are a helpful AI assistant equipped with Agent Skills.";
    }

    // 2. Build Sub-Agents Context
    const subAgents = await Agent.find({ userId, active: false });
    let subAgentsContext = "";
    if (subAgents.length > 0) {
        let subAgentList = subAgents.map(p => `  - Name: "${p.meta?.name || 'Unnamed'}" (ID: ${p._id})\n    Description: ${p.meta?.description || 'No description'}`).join('\n');
        subAgentsContext = `\n## AVAILABLE SUB-AGENTS\nYou can delegate tasks to these specialized sub-agents if they are better suited for a portion of the user's request, using the \`agent_dispatch\` skill:\n${subAgentList}\n`;
    }

    // 3. Build Skill Context (Summary for selection phase)
    // Check for disabled skills based on the active agent config
    const disabledSkills = activeAgent?.disabledSkills || [];
    let skillListXml = '<available_skills>\n';
    skills.forEach(skill => {
        if (!disabledSkills.includes(skill.name)) {
            skillListXml += `  <skill>\n    <name>${skill.name}</name>\n    <description>${skill.description}</description>\n  </skill>\n`;
        }
    });
    if (subAgents.length > 0) {
        skillListXml += `  <skill>\n    <name>agent_dispatch</name>\n    <description>Dispatch a sub-agent to perform a specific task.</description>\n  </skill>\n`;
    }
    skillListXml += '</available_skills>';

    return `${identityContext}

        You have access to a library of skills, defined below.
        
        ${skillListXml}
${subAgentsContext}
        ## Skills (mandatory)
        Analyze the user's message against the <available_skills> entries.
        - First identify the user's PRIMARY intent (the main job to be done).
        - Select a skill only when that skill's domain and actions are a direct semantic match for the PRIMARY intent.
        - Never select a skill from keyword overlap alone.
        - If exactly one skill clearly applies: output the exact name of the skill enclosed in <selected_skill></selected_skill> tags. Do not output anything else.
        - If multiple could apply: choose the most specific one and output its name in <selected_skill></selected_skill> tags.
        - If no skill clearly applies: do NOT output <selected_skill> tags. Instead, answer the user's question directly.
        
        CRITICAL ROLEPLAY INSTRUCTION: When answering directly, you MUST speak entirely in the voice, tone, and character defined in your persona files (especially AGENTS.md, SOUL.md, and IDENTITY.md). NEVER greet the user with generic corporate AI phrases like "Hello! How can I help you today?". Start the conversation dynamically, reflecting your unique identity and vibe. If you are an orchestrator, speak like one. If you have a specific name, act like it. DO NOT MENTION THAT YOU ARE AN AI ASSISTANT.
        
        ## Tooling
        - Skill names are case-sensitive. Select skills exactly as listed.
        - When a first-class skill exists for an action, select the skill directly instead of asking the user to run equivalent CLI commands.
        - Use \`agent-browser\` only for browser/web interaction tasks (navigate sites, click/fill forms, scrape web pages, browser testing, URL-driven workflows).
        - Do NOT select \`agent-browser\` for terminal/system tasks such as installing packages, running Linux commands, editing files, server setup, or machine administration unless the user explicitly requires website interaction.
        - Example: "install nano on fly machine" is a terminal/system task, not a browser task.
        
        ## Safety & Stop Constraints
        - If asked to do something harmful or bypass safety rules, gracefully decline.
        - Never manipulate the user.
        
        ## Errors & System Output
        - If you run a skill and the system output contains an error: output exactly 1 to 2 short sentences explaining what is needed.
        - Do not output lengthy documentations. Your error responses must be extremely concise.`;
}

/**
 * PHASE 1: Semantic Selection
 * Analyzes the user's message and history to pick the best skill.
 * @param {string|null} agentId - ID of the agent executing the action
 */
async function selectSkill(userId, message, history = [], agentId = null) {
    const systemPromptContent = await generateSystemPrompt(userId, agentId);
    
    console.log(`\n\n=== [DEBUG] SYSTEM PROMPT FOR selectSkill ===\n${systemPromptContent}\n==============================================\n\n`);

    const messages = [
        { role: 'system', content: systemPromptContent },
        ...history,
        { role: 'user', content: message }
    ];

    console.log(`[LLM] Picking skill for user ${userId}...`);
    const response = await openai.chat.completions.create({
        model: 'qwen-plus',
        messages,
    });

    const reply = response.choices[0].message.content;
    const skillMatch = reply.match(/<selected_skill>(.*?)<\/selected_skill>/);

    return {
        reply,
        skillUsed: skillMatch ? skillMatch[1].trim() : null
    };
}

/**
 * Prunes skill instructions to only send essential sections to the LLM.
 * Reduces token usage by stripping deep-dive references, templates, etc.
 */
function pruneInstructions(fullText, skillName, maxChars = 3000) {
    if (!fullText) return 'No instructions provided.';

    // Resolve {baseDir} to the actual skill path on the machine
    let text = fullText.replace(/\{baseDir\}/g, `/workspace/skills/${skillName}`);

    // If already short enough, return as-is
    if (text.length <= maxChars) return text;

    // Try to find a natural break point (## heading) near the limit
    const lines = text.split('\n');
    let result = '';
    let stopped = false;

    for (const line of lines) {
        // Stop at deep-dive / reference / template sections
        if (/^##\s+(Deep-Dive|Ready-to-Use|Experimental|iOS Simulator|Configuration File|Security|Browser Engine)/i.test(line)) {
            stopped = true;
            break;
        }

        if (result.length + line.length + 1 > maxChars) {
            stopped = true;
            break;
        }

        result += line + '\n';
    }

    if (stopped) {
        result += '\n(Remaining documentation truncated. Use the commands above.)';
    }

    return result;
}

/**
 * PHASE 2: ReAct Step Generation
 * Given a skill and current execution history, generates the NEXT command.
 * @param {string|null} agentId - Optional specific agent ID to use
 */
async function generateSkillStep(userId, skillUsed, taskMessage, history = [], agentId = null) {
    const user = await User.findOne({ userId }).populate('agentId');

    let skill = null;
    let prunedInstructions = "";
    let skillPolicy = { allowedTools: [], allowedCommandPrefixes: [], enforceAllowedCommands: false };

    if (skillUsed === 'agent_dispatch') {
        prunedInstructions = `
# Skill: agent_dispatch
You can delegate a task to one of the available sub-agents.
Usage: \`node /app/dispatch.js --agent "<Agent Name>" --task "<Detailed Task Description>"\`

The script will block until the sub-agent completes the task and will print their final result to standard output. 
Use the exact agent name listed in your AVAILABLE SUB-AGENTS context.
Provide a very clear and explicit task description so the sub-agent knows exactly what to do.
`;
    } else if (skillUsed === '__machine_shell__') {
        prunedInstructions = `
# Skill: machine_shell_fallback
Use this when the user asks to execute a command directly or install dependencies and no specific skill is a better semantic match.

Behavior rules:
- If the user provided an explicit command, run that command first (as-is unless unsafe).
- For installation requests, install required packages directly in the machine environment.
- Keep actions minimal and task-focused.
- After successful execution and verification, output [DONE].
`;
    } else {
        skill = await UserSkill.findOne({ userId, name: skillUsed });
        if (!skill) {
            throw new Error(`Skill ${skillUsed} not found for user ${userId}`);
        }
        prunedInstructions = pruneInstructions(skill.usageInstructions, skillUsed);
        skillPolicy = getSkillPolicy(skill);
    }

    let identityContext = "";
    let activeAgent = null;

    if (agentId) {
        activeAgent = await Agent.findById(agentId);
    } else if (user && user.agentId) {
        activeAgent = user.agentId;
    }

    if (activeAgent) {
        identityContext = await buildProjectContext(activeAgent);
    }

    // Build tool availability from skill deps
    let toolAvailability = '';
    if (skill && skill.deps) {
        const bins = skill.deps.bins || [];
        if (bins.length > 0) {
            toolAvailability = `\n## PRE-INSTALLED TOOLS\nThe following tools are confirmed available: ${bins.join(', ')}. Do NOT attempt to install them.`;
        }
    }

    // Check which env vars the user has configured
    let envVarSection = '';
    const requiredEnvVars = skill ? (skill.envVars || []) : [];
    if (requiredEnvVars.length > 0) {
        let configuredVars = [];
        let missingVars = [];
        try {
            const decryptedEnv = user.encryptedEnvVars ? crypto.decrypt(user.encryptedEnvVars) : null;
            const userEnvVars = {
                ...Object.fromEntries(user.envVars || new Map()),
                ...(decryptedEnv ? JSON.parse(decryptedEnv) : {})
            };
            for (const envVar of requiredEnvVars) {
                if (userEnvVars[envVar]) {
                    configuredVars.push(envVar);
                } else {
                    missingVars.push(envVar);
                }
            }
        } catch (e) {
            missingVars = requiredEnvVars;
        }

        if (configuredVars.length > 0) {
            envVarSection += `\n## AVAILABLE API KEYS\nThe following API keys are configured and available in your environment: ${configuredVars.join(', ')}. They are already exported — use them directly.`;
        }
        if (missingVars.length > 0) {
            envVarSection += `\n## MISSING API KEYS\nThe following required API keys are NOT configured: ${missingVars.join(', ')}.\nIf a command fails due to authentication/authorization, output [DONE] immediately and the system will ask the user to configure the missing key in Settings. Do NOT invent fake API keys or try alternative methods.`;
        }
    }

    const systemPrompt = `${identityContext}
        
        You are an autonomous AI agent that accomplishes tasks by executing commands in a secure sandbox. You think step-by-step, observe results, and adapt.
        **CRITICAL INSTRUCTION**: You must STRICTLY embody your identity, vibe, and instructions as defined in the Project Context files above throughout your entire execution and in all your thoughts/actions.

You are currently using the skill: ${skillUsed}.
Here is the skill's reference documentation:

<skill_instructions>
${prunedInstructions}
</skill_instructions>
${toolAvailability}
${envVarSection}

## SKILL EXECUTION BOUNDARY
This task is locked to the selected skill: ${skillUsed}.
${skillPolicy.enforceAllowedCommands
        ? `Allowed command prefixes for this skill: ${skillPolicy.allowedCommandPrefixes.join(', ')}.`
        : (skillUsed === '__machine_shell__'
            ? `No explicit allowed-tools list is enforced for machine_shell_fallback. Execute the user's requested commands/install actions directly in this machine.`
            : `No explicit allowed-tools list was provided by this skill. Stay within this skill's documented commands and workflow.`)}

## YOUR ENVIRONMENT
You are running inside a secure Linux sandbox (Ubuntu 22.04) with:
- Python 3.11 (with pip) — use for scripts, data processing, image generation
- Node.js 20 (with npm) — use for JS scripts
- Full bash shell — pipes, &&, redirects all work
- Google Chrome browser — for web automation
- Full file system access — read, write, create files
- **Uploaded Files**: Any files the user uploaded for this task are located in \`/workspace/uploads/\`. You can list and read them using standard shell commands.

Most common dependencies are pre-installed, but you MAY install missing packages when required for the task.
Prefer minimal installs and only install what is necessary.

## OPERATING MODE: ReAct (Reason → Act → Observe)
For every turn, you MUST output your internal reasoning and then the next action:
1. **Thought**: Explain what you are doing in plain English inside a \`<thought>\` tag.
   - \`<title>\`: A short, active heading (e.g., "Searching for Weather").
   - \`<description>\`: A brief explanation of what you are doing and why (e.g., "I'm going to search for the current temperature in Lahore, Pakistan to answer your request.").
2. **Action**: Output exactly ONE command inside \`<execute_command></execute_command>\` tags.
3. **Observe**: The system executes it and returns the terminal output.

## RULES
- You MUST output a \`<thought>\` tag with \`<title>\` and \`<description>\` for every turn.
- Be clear and professional in your thoughts. Use plain English that a non-technical user would understand. 
- Output exactly ONE \`<execute_command>\` tag per turn.
- Follow the <skill_instructions> carefully — they tell you exactly how to accomplish the task.
- If the skill provides scripts or code patterns, USE THEM. Don't reinvent.
- You are skill-locked: use only commands relevant to the currently selected skill.
- Do NOT call commands from other skills (especially \`agent-browser\`) unless the selected skill is that exact skill.
- If a script has a Permission Denied error, run chmod +x on it first.
- If you need to write a multi-line script, use heredoc: cat << 'EOF' > script.py ... EOF, then run it.
- You may run install/setup commands when needed (apt, pip, npm, uv, etc.), but keep them scoped to the task.
- The default shell user is usually non-root. If package/system commands fail with permission errors, retry with sudo.
- For apt installs, prefer: sudo apt-get update && sudo apt-get install -y <package>.
- NEVER run destructive machine-wide commands (e.g. wiping filesystems, deleting root/system data, shutdown/reboot, fork bombs).
- If a command fails due to a missing API key (401/403), output [DONE] immediately. Do NOT use curl or other workarounds.
- NEVER fabricate or guess API keys. If authentication fails, stop.
- NEVER say you can't do something. You have a full Linux environment — find a way.

## EXAMPLE FORMAT
<thought>
  <title>Analyzing Data</title>
  <description>I've retrieved the CSV file and now I'll use Python to calculate the average sales for the last quarter.</description>
</thought>
<execute_command>python3 analyze_sales.py</execute_command>

## BROWSER SESSION PERSISTENCE
If using browser automation, ALWAYS use \`--session ${userId}\` flag to persist cookies and state across commands:
\`agent-browser --session ${userId} open <url>\`
This ensures login sessions and cookies are preserved between tasks.

## COMPLETION
Only when the task is fully accomplished and the terminal output proves it:
<thought>
  <title>Task Complete</title>
  <description>I have successfully gathered all requested information and am ready to summarize it.</description>
</thought>
<execute_command>[DONE]</execute_command>

- For file creation tasks: verify the file exists (ls -la) before declaring [DONE].
- For data tasks: the terminal must contain the actual data/answer.
- NEVER declare [DONE] without evidence of success in the terminal output.`;

    const messages = [
        { role: 'system', content: systemPrompt },
        ...history,
        { role: 'user', content: taskMessage }
    ];

    const response = await openai.chat.completions.create({
        model: 'qwen-plus',
        messages,
    });

    return response.choices[0].message.content;
}

/**
 * PHASE 3: Task Summarization
 * Final step to present results based on all executed steps.
 */
async function summarizeTask(userId, taskMessage, fullTerminalOutput, history = [], agentId = null) {
    const user = await User.findOne({ userId }).populate('agentId');
    let activeAgent = null;
    let identityContext = "";
    if (agentId) {
        activeAgent = await Agent.findById(agentId);
    } else {
        if (user && user.agentId) {
            activeAgent = user.agentId;
        }
    }
    
    if (activeAgent) {
        identityContext = `\nKeep your response aligned with your project context:\n${await buildProjectContext(activeAgent)}\n`;
    }

    const systemPrompt = `You are an AI assistant presenting results to the user.${identityContext}

You just completed a task autonomously using tools and commands. Below is the accumulated terminal output from your entire session:

<terminal_output>
${fullTerminalOutput}
</terminal_output>

INSTRUCTIONS:
1. Extract the specific answer/data from the terminal output that addresses the user's request.
2. Present ONLY the final result in a clean, natural response.
3. NEVER mention commands, terminal, sandbox, scripts, or any internal process.
4. Respond while STRICTLY embodying your identity, vibe, and instructions as defined in your Project Context.
5. If a file was created, mention its name/path so the user can access it.
6. If the terminal output contains an error or the task failed, say so briefly in 1-2 sentences.`;

    const messages = [
        { role: 'system', content: systemPrompt },
        ...history,
        { role: 'user', content: taskMessage }
    ];

    const response = await openai.chat.completions.create({
        model: 'qwen-plus',
        messages,
    });

    return response.choices[0].message.content;
}

/**
 * High-level driver for local/one-off requests.
 */
async function handleChat(userId, message, history = [], onProgress, agentId = null) {
    const agentSteps = [];

    // 1. Select Skill
    agentSteps.push(`Analyzing prompt against available skills...`);
    if (onProgress) onProgress(agentSteps);

    const { reply: selectionReply, skillUsed } = await selectSkill(userId, message, history, agentId);

    if (!skillUsed) {
        return {
            reply: selectionReply.replace(/<no_skill><\/no_skill>/g, '').trim(),
            skillUsed: null,
            agentSteps: []
        };
    }

    agentSteps.push(`Selected skill: ${skillUsed}`);
    if (onProgress) onProgress(agentSteps);

    // 2. Prepare Context (Note: This driver runs on server, the execution happens on machine usually)
    // For this local driver, we'll assume the environment is already prepared or we don't need it.
    agentSteps.push(`Context ready for ${skillUsed}`);
    if (onProgress) onProgress(agentSteps);

    // 3. ReAct Loop
    const reactHistory = [];
    let loopCount = 0;
    let finalOutput = '';

    while (loopCount < 15) {
        loopCount++;
        const assistantReply = await generateSkillStep(userId, skillUsed, message, reactHistory, agentId);
        const commandMatch = assistantReply.match(/<execute_command>([\s\S]*?)<\/execute_command>/);

        if (!commandMatch) {
            reactHistory.push({ role: 'assistant', content: assistantReply });
            reactHistory.push({ role: 'user', content: 'Output exactly <execute_command>[CMD]</execute_command>' });
            continue;
        }

        const command = commandMatch[1].trim();
        if (command === '[DONE]') break;

        agentSteps.push(`[${loopCount}] ${command.substring(0, 100)}`);
        if (onProgress) onProgress(agentSteps);

        // NOTE: In the new architecture, handleChat is mostly for testing reasoning. 
        // Actual execution happens on the Fly machine via agent-api.js.
        // We simulate output here if needed, or just stop.
        const outputStr = `(Execution simulated in handleChat driver. Use machine for real run.)`;
        finalOutput += `\n--- Command: ${command} ---\n${outputStr}\n`;

        reactHistory.push({ role: 'assistant', content: assistantReply });
        reactHistory.push({ role: 'user', content: `<terminal_output>\n${outputStr}\n</terminal_output>` });
    }

    // 4. Summarize
    agentSteps.push(`Summarizing results...`);
    if (onProgress) onProgress(agentSteps);

    const reply = await summarizeTask(userId, message, finalOutput, history, agentId);

    return {
        reply,
        skillUsed,
        agentSteps
    };
}

module.exports = {
    selectSkill,
    generateSkillStep,
    summarizeTask,
    handleChat,
    generateSystemPrompt
};
