const fs = require('fs');
const path = require('path');
const SkillFetcher = require('./SkillFetcher');
const { parseSkill } = require('./SkillParser');
const UserSkill = require('../models/UserSkill');

/**
 * Orchestrates skill installation from various sources
 */
class SkillInstaller {
    /**
     * @param {string} userId 
     * @param {string} source github:owner/repo, https://..., etc.
     */
    static async install(userId, source) {
        console.log(`[SkillInstaller] Installing skill for user ${userId} from ${source}...`);

        // 1. Fetch raw files
        const { files: rawFiles, overrideName } = await SkillFetcher.fetch(source);

        // 2. Resilient SKILL.md/Metadata Detection
        let skillMd = null;
        const candidateNames = ['SKILL.md', 'skill.md', 'README.md', 'readme.md'];

        for (const name of candidateNames) {
            if (rawFiles.has(name)) {
                skillMd = rawFiles.get(name);
                console.log(`[SkillInstaller] Found metadata file: ${name}`);
                break;
            }
        }

        if (!skillMd) {
            const allFiles = Array.from(rawFiles.keys());
            const fuzzyMatch = allFiles.find(f => candidateNames.some(c => c.toLowerCase() === f.toLowerCase()));
            if (fuzzyMatch) {
                skillMd = rawFiles.get(fuzzyMatch);
                console.log(`[SkillInstaller] Found fuzzy metadata match: ${fuzzyMatch}`);
            }
        }

        if (!skillMd) {
            throw new Error(`Invalid skill: Missing SKILL.md or README.md in the bundle.`);
        }

        const parsed = parseSkill(skillMd);
        const { meta, usageInstructions } = parsed;

        // Flexible name resolution: frontmatter → first markdown heading → overrideName
        let resolvedName = meta.name;
        if (!resolvedName) {
            // Try extracting from the first # heading in the markdown
            const headingMatch = (parsed.body || skillMd).match(/^#\s+(.+)$/m);
            if (headingMatch) {
                resolvedName = headingMatch[1].trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
                console.log(`[SkillInstaller] No frontmatter name found, using heading: "${resolvedName}"`);
            }
        }
        if (!resolvedName && overrideName) {
            resolvedName = overrideName;
            console.log(`[SkillInstaller] Using override name: "${resolvedName}"`);
        }
        if (!resolvedName) {
            throw new Error('Invalid skill: Could not determine skill name from SKILL.md frontmatter, headings, or --skill flag.');
        }

        const skillName = overrideName || resolvedName;

        // 3. Write to Filesystem
        const usersDir = path.resolve(__dirname, '../users');
        const userSkillsDir = path.join(usersDir, userId, 'skills', skillName);

        console.log(`[SkillInstaller] Writing skill files to: ${userSkillsDir}`);
        fs.mkdirSync(userSkillsDir, { recursive: true });

        for (const [relPath, content] of rawFiles.entries()) {
            const fullPath = path.join(userSkillsDir, relPath);
            fs.mkdirSync(path.dirname(fullPath), { recursive: true });
            fs.writeFileSync(fullPath, content);
        }

        // 4. Detect scripts and runtime
        const scripts = [];
        for (const path of rawFiles.keys()) {
            if (path.startsWith('scripts/')) {
                scripts.push(path.replace('scripts/', ''));
            }
        }

        // 5. Save to UserSkill model
        const skillData = {
            userId,
            name: skillName,
            description: meta.description || '',
            emoji: meta.metadata?.clawdbot?.emoji || '🛠️',
            source,
            sourceType: source.startsWith('github:') ? 'github' : (source.startsWith('npm:') ? 'npm' : 'url'),
            deps: {
                bins: meta.metadata?.clawdbot?.requires?.bins || [],
                pip: meta.metadata?.clawdbot?.requires?.pip || [],
                npm: meta.metadata?.clawdbot?.requires?.npm || []
            },
            primaryEnv: meta.metadata?.clawdbot?.primaryEnv,
            envVars: meta.metadata?.clawdbot?.envVars || [],
            scripts,
            entrypoint: scripts.length > 0 ? scripts[0] : null,
            runtime: scripts.length > 0 ? this.detectRuntime(scripts[0]) : 'bash',
            rawFiles: Object.fromEntries(rawFiles),
            localPath: userSkillsDir,
            usageInstructions,
            enabled: true
        };

        const existing = await UserSkill.findOne({ userId, name: skillName });
        if (existing) {
            console.log(`[SkillInstaller] Updating existing skill: ${skillName}`);
            Object.assign(existing, skillData, { updatedAt: Date.now() });
            await existing.save();
            return existing;
        } else {
            console.log(`[SkillInstaller] Creating new skill: ${skillName}`);
            const newSkill = new UserSkill(skillData);
            await newSkill.save();
            return newSkill;
        }
    }

    static detectRuntime(filename) {
        if (filename.endsWith('.py')) return 'python';
        if (filename.endsWith('.js') || filename.endsWith('.ts')) return 'node';
        return 'bash';
    }
}

module.exports = SkillInstaller;
