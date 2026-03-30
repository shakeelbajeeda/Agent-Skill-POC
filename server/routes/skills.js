const express = require('express');
const router = express.Router();
const UserSkill = require('../models/UserSkill');
const SkillInstaller = require('../lib/SkillInstaller');
const SkillLoader = require('../lib/SkillLoader');
const fs = require('fs');
const path = require('path');

// GET /api/skills
// List all enabled skills for a user
router.get('/', async (req, res) => {
    const userId = req.user.userId;

    try {
        const skills = await UserSkill.find({ userId });

        // Return structured data for the UI
        const skillList = skills.map(s => ({
            name: s.name,
            description: s.description,
            emoji: s.emoji || '🛠️',
            source: s.source,
            enabled: s.enabled
        }));

        res.json(skillList);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PATCH /api/skills/:name/toggle
// Toggle the enabled status of a skill
router.patch('/:name/toggle', async (req, res) => {
    const { name } = req.params;
    const userId = req.user.userId;

    try {
        const skill = await UserSkill.findOne({ userId, name });
        if (!skill) return res.status(404).json({ error: 'Skill not found' });

        skill.enabled = !skill.enabled;
        skill.updatedAt = Date.now();
        await skill.save();

        res.json({ status: 'ok', enabled: skill.enabled });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE /api/skills/:name
// Remove a skill record and its directory
router.delete('/:name', async (req, res) => {
    const { name } = req.params;
    const userId = req.user.userId;

    try {
        const skill = await UserSkill.findOne({ userId, name });
        if (!skill) return res.status(404).json({ error: 'Skill not found' });

        // 1. Remove from Database
        await UserSkill.deleteOne({ _id: skill._id });

        // 2. Remove from Filesystem
        if (skill.localPath && fs.existsSync(skill.localPath)) {
            console.log(`[SkillsRoute] Removing skill directory: ${skill.localPath}`);
            fs.rmSync(skill.localPath, { recursive: true, force: true });
        }

        // 3. Refresh Loader
        await SkillLoader.loadSkills();

        res.json({ status: 'ok', message: `Skill ${name} removed successfully.` });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/skills/install
// Install a skill from a source (github, url)
router.post('/install', async (req, res) => {
    const { source } = req.body;
    const userId = req.user.userId;
    if (!source) {
        return res.status(400).json({ error: 'source is required' });
    }

    try {
        const skill = await SkillInstaller.install(userId, source);
        res.json({
            status: 'ok',
            message: `Skill ${skill.name} installed successfully.`,
            skill: {
                name: skill.name,
                description: skill.description,
                emoji: skill.emoji
            }
        });
    } catch (err) {
        console.error('[SkillsRoute] Install Error:', err);
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
