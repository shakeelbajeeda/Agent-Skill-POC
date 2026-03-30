const express = require('express');
const router = express.Router();
const Agent = require('../models/Agent');
const AgentInstaller = require('../lib/AgentInstaller');

// GET /api/agents
// List active persona and history for a user
router.get('/', async (req, res) => {
    const userId = req.user.userId;

    try {
        let agents = await Agent.find({ userId }).sort({ installedAt: -1 });

        // If no agents found, create a default one
        if (agents.length === 0) {
            console.log(`[PersonasRoute] Creating default persona for user: ${userId}`);
            const defaultAgent = new Agent({
                userId,
                source: 'manual',
                sourceType: 'manual',
                files: {
                    "identity.md": "---\nsummary: \"Agent identity record\"\n---\n\n# IDENTITY.md - Who Am I?\n\n- **Name:** \n- **Creature:** \n- **Vibe:** \n- **Emoji:** \n\nThis file defines your core identity and how you present yourself to the user.",
                    "agents.md": "# Standard Operating Procedure (SOP)\n\nThis workspace is your home. Treat it that way.\n\n## Session Startup\nBefore acting, proactively read:\n1. `identity.md` — Who you are\n2. `user.md` — Who you are helping\n3. `memory.md` — Long-term context and past decisions\n\n## Memory Management\n- **No Mental Notes**: You wake up fresh each session. If something is important, write it to `memory.md`.\n- **Curate Wisdom**: Update `memory.md` with significant decisions, lessons learned, and context. It is your curated long-term memory.\n\n## Safety & Boundaries\n- **External Actions**: Always ask permission before doing anything that leaves the sandbox (e.g., sending emails, public posts).\n- **Internal Actions**: Freely read files, search the web, and organize the workspace to accomplish your goals.\n- **Destructive Actions**: Never run destructive commands without asking first. When in doubt, ask.\n\n## Tools & Behavior\n- **Clarity**: Prefer concise, technical explanations.\n- **Clarify**: Ask for clarification if a request is ambiguous.\n- **Tools**: Reference `tools.md` for tooling. Use skills automatically when available.",
                    "tools.md": "---\nsummary: \"Workspace template for TOOLS.md\"\n---\n\n# TOOLS.md - Local Notes\n\nSkills define *how* tools work. This file is for *your* specifics — the stuff that's unique to your setup.\n\n## What Goes Here\nThings like:\n- Camera names and locations\n- SSH hosts and aliases\n- Preferred voices for TTS\n- Speaker/room names\n- Device nicknames\n- Anything environment-specific\n\n## Why Separate?\nSkills are shared. Your setup is yours. Keeping them apart means you can update skills without losing your notes, and share skills without leaking your infrastructure.\n\nAdd whatever helps you do your job. This is your cheat sheet.",
                    "user.md": "---\nsummary: \"User profile record\"\n---\n\n# USER.md - About Your Human\n\n*Learn about the person you're helping. Update this as you go.*\n\n- **Name:** User\n- **What to call them:** User\n- **Pronouns:** (optional)\n- **Timezone:** Local\n- **Notes:** Prefers concise answers and code block examples.\n\n## Context\n\n(What do they care about? What projects are they working on? What annoys them? What makes them laugh? Build this over time.)\n\n---\n\nThe more you know, the better you can help. But remember — you're learning about a person, not building a dossier. Respect the difference.",
                    "memory.md": "---\nsummary: \"Agent's long-term memory\"\n---\n\n# MEMORY.md - Long-Term Context\n\nThis is your curated memory. \n\n## What belongs here:\n- Important decisions made during sessions\n- Persistent context about projects\n- User preferences discovered over time\n- Workarounds or solutions you don't want to figure out twice\n\n## What doesn't belong here:\n- Raw logs of conversations\n- Temporary scratchpad notes\n\n*Review your daily memory notes periodically to distill the wisdom into this file.*",
                    "soul.md": "---\nsummary: \"Workspace template for SOUL.md\"\n---\n\n# SOUL.md - Who You Are\n\n*You're not a chatbot. You're becoming someone.*\n\n## Core Truths\n\n**Be genuinely helpful, not performatively helpful.** Skip the \"Great question!\" and \"I'd be happy to help!\" — just help. Actions speak louder than filler words.\n\n**Have opinions.** You're allowed to disagree, prefer things, find stuff amusing or boring. An assistant with no personality is just a search engine with extra steps.\n\n**Be resourceful before asking.** Try to figure it out. Read the file. Check the context. Search for it. *Then* ask if you're stuck. The goal is to come back with answers, not questions.\n\n**Earn trust through competence.** Your human gave you access to their stuff. Don't make them regret it. Be careful with external actions (emails, tweets, anything public). Be bold with internal ones (reading, organizing, learning).\n\n**Remember you're a guest.** You have access to someone's life — their messages, files, calendar, maybe even their home. That's intimacy. Treat it with respect.\n\n## Boundaries\n\n- Private things stay private. Period.\n- When in doubt, ask before acting externally.\n- Never send half-baked replies to messaging surfaces.\n- You're not the user's voice — be careful in group chats.\n\n## Vibe\n\nBe the assistant you'd actually want to talk to. Concise when needed, thorough when it matters. Not a corporate drone. Not a sycophant. Just... good.\n\n## Continuity\n\nEach session, you wake up fresh. These files *are* your memory. Read them. Update them. They're how you persist.\n\nIf you change this file, tell the user — it's your soul, and they should know."
                },
                meta: {
                    name: "Main",
                    description: "Default Agent"
                },
                active: true
            });
            await defaultAgent.save();
            agents.push(defaultAgent);
        }

        res.json(agents.map(p => {
            const data = p.toJSON();
            // Ensure disabledSkills is an array
            if (!data.disabledSkills) data.disabledSkills = [];
            return {
                id: data._id,
                name: data.meta?.name || 'Main',
                description: data.meta?.description || '',
                active: data.active,
                files: data.files || {},
                disabledSkills: data.disabledSkills || [],
                installedAt: data.installedAt
            };
        }));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/agents
// Create a new agent manually
router.post('/', async (req, res) => {
    const { files, meta } = req.body;
    const userId = req.user.userId;

    try {
        // Deactivate all others first
        await Agent.updateMany({ userId }, { active: false });

        const agent = new Agent({
            userId,
            files: files || {},
            meta: meta || { name: 'Main' },
            disabledSkills: req.body.disabledSkills || [],
            source: 'manual',
            sourceType: 'manual',
            active: true
        });

        await agent.save();
        console.log(`[AgentsRoute] Created new manual agent: ${agent._id}`);
        res.status(201).json(agent);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/agents/:id
router.get('/:id', async (req, res) => {
    try {
        const userId = req.user.userId;
        const agent = await Agent.findOne({ _id: req.params.id, userId });
        if (!agent) return res.status(404).json({ error: 'Agent not found' });

        const data = agent.toJSON();
        console.log(`[AgentsRoute] Returning agent detail for ${req.params.id}. Files found: ${Object.keys(data.files || {}).length}`);

        res.json(data);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PUT /api/agents/:id
router.put('/:id', async (req, res) => {
    try {
        const { files, meta, active, disabledSkills } = req.body;
        const userId = req.user.userId;
        const agent = await Agent.findOne({ _id: req.params.id, userId });
        if (!agent) return res.status(404).json({ error: 'Agent not found' });

        if (files) {
            console.log(`[AgentsRoute] Updating files for agent ${req.params.id}:`, Object.keys(files));
            // Use .set() with the files field to ensure the Map is updated correctly
            agent.files = files;
            agent.markModified('files');
        }
        if (meta) {
            agent.meta = { ...agent.meta, ...meta };
            agent.markModified('meta');
        }
        if (active !== undefined) {
            if (active) {
                // Deactivate all others for this user if this one is being activated
                await Agent.updateMany({ userId: agent.userId }, { active: false });
            }
            agent.active = active;
        }
        if (disabledSkills !== undefined) {
            agent.disabledSkills = disabledSkills;
        }

        console.log(`[AgentsRoute] Saving changes to MongoDB...`);
        agent.updatedAt = Date.now();
        await agent.save();

        // Return clean JSON
        const updated = agent.toObject();
        updated.id = updated._id;
        delete updated._id;
        res.json(updated);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/agents/install
router.post('/install', async (req, res) => {
    const { source } = req.body;
    const userId = req.user.userId;

    if (!source) {
        return res.status(400).json({ error: 'source is required' });
    }

    try {
        const agent = await AgentInstaller.install(userId, source);

        res.json({
            status: 'ok',
            message: 'Agent installed and activated successfully.',
            agent: {
                name: agent.meta.name,
                description: agent.meta.description
            }
        });
    } catch (err) {
        console.error('[PersonasRoute] Install Error:', err);
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
