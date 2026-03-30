const express = require('express');
const router = express.Router();
const crypto = require('../lib/crypto');
const User = require('../models/User');
const FlyManager = require('../lib/FlyManager');

// GET /api/user/settings
router.get('/settings', async (req, res) => {
    try {
        const user = await User.findOne({ userId: req.user.userId });
        if (!user) {
            return res.json({ envVars: {} });
        }

        // Merge non-sensitive and sensitive vars for display
        const normalVars = Object.fromEntries(user.envVars || new Map());
        let sensitiveVars = {};
        if (user.encryptedEnvVars) {
            try {
                sensitiveVars = JSON.parse(crypto.decrypt(user.encryptedEnvVars) || '{}');
            } catch (e) {
                console.warn('[Settings] Failed to decrypt env vars:', e.message);
            }
        }

        // Mask sensitive values for display (show key names, hide values)
        const maskedSensitive = {};
        for (const key of Object.keys(sensitiveVars)) {
            maskedSensitive[key] = '••••••••';
        }

        res.json({
            envVars: { ...normalVars, ...maskedSensitive },
            hasSensitiveVars: Object.keys(sensitiveVars).length > 0
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/user/settings
router.post('/settings', async (req, res) => {
    const { envVars } = req.body;
    try {
        const userId = req.user.userId;
        let user = await User.findOne({ userId });
        if (!user) {
            user = new User({ userId });
        }

        // Separate sensitive and non-sensitive vars
        const sensitiveKeys = ['OPENAI_API_KEY', 'JINA_API_KEY', 'ANTHROPIC_API_KEY', 'GITHUB_TOKEN', 'GOOGLE_API_KEY'];
        const sensitive = {};
        const normal = {};

        // Load existing sensitive vars to preserve unchanged ones
        let existingSensitive = {};
        if (user.encryptedEnvVars) {
            try {
                existingSensitive = JSON.parse(crypto.decrypt(user.encryptedEnvVars) || '{}');
            } catch (e) { /* ignore */ }
        }

        for (const [key, value] of Object.entries(envVars)) {
            if (sensitiveKeys.includes(key.toUpperCase()) || key.toUpperCase().includes('KEY') || key.toUpperCase().includes('TOKEN') || key.toUpperCase().includes('SECRET')) {
                // If value is the masked placeholder, preserve existing value
                if (value === '••••••••' && existingSensitive[key]) {
                    sensitive[key] = existingSensitive[key];
                } else {
                    sensitive[key] = value;
                }
            } else {
                normal[key] = value;
            }
        }

        user.envVars = normal;
        if (Object.keys(sensitive).length > 0) {
            user.encryptedEnvVars = crypto.encrypt(JSON.stringify(sensitive));
        }

        user.lastActive = new Date();
        await user.save();

        // Hot-sync env vars to running machine if one exists
        if (user.machineId && user.machineState === 'running') {
            try {
                await FlyManager.syncUserEnvToSandbox(user.machineId, user, { waitForReady: true, force: true });
                console.log(`[Settings] Synced env vars to running machine ${user.machineId}`);
            } catch (syncErr) {
                console.warn(`[Settings] Could not sync env to machine: ${syncErr.message}`);
            }
        }

        res.json({ status: 'ok', message: 'Settings updated' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});


// GET /api/user/bundle
// Returns a tar.gz bundle of the user's workspace (skills + agents)
router.get('/bundle', async (req, res) => {
    const userId = req.user.userId;
    const projectRoot = path.resolve(__dirname, '../../');

    // Paths to include
    const globalSkillsPath = path.join(projectRoot, 'skills');
    const userSkillsPath = path.join(projectRoot, 'server', 'users', userId, 'skills');
    const userAgentsPath = path.join(projectRoot, 'server', 'users', userId, 'agents');

    res.attachment(`${userId}-workspace.tar.gz`);
    const archive = archiver('tar', { gzip: true });

    archive.on('error', (err) => {
        res.status(500).send({ error: err.message });
    });

    archive.pipe(res);

    // 1. Add global skills to /workspace/skills
    if (fs.existsSync(globalSkillsPath)) {
        archive.directory(globalSkillsPath, 'skills');
    }

    // 2. Add user skills to /workspace/skills (merge/overwrite)
    if (fs.existsSync(userSkillsPath)) {
        archive.directory(userSkillsPath, 'skills');
    }

    // 3. Add user agents to /workspace/agents
    if (fs.existsSync(userAgentsPath)) {
        archive.directory(userAgentsPath, 'agents');
    }

    await archive.finalize();
});

module.exports = router;
