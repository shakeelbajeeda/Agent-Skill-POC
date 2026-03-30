const { parseSkill } = require('./SkillParser');

function normalizeAllowedTools(value) {
    if (!value) return [];
    if (Array.isArray(value)) return value.map(v => String(v).trim()).filter(Boolean);
    if (typeof value === 'string') {
        return value.split(',').map(v => v.trim()).filter(Boolean);
    }
    return [];
}

function extractAllowedCommandPrefixes(allowedTools = []) {
    const prefixes = [];

    for (const toolSpec of allowedTools) {
        const spec = String(toolSpec || '').trim();
        if (!spec) continue;

        // AgentSkills-style: Bash(agent-browser:*), Bash(npx agent-browser:*)
        const bashMatch = spec.match(/^Bash\((.+)\)$/i);
        if (bashMatch) {
            const inner = bashMatch[1].trim();
            const commandPrefix = inner.split(':')[0].trim();
            if (commandPrefix) prefixes.push(commandPrefix);
            continue;
        }

        // Fallback: accept raw command prefixes directly.
        prefixes.push(spec);
    }

    return Array.from(new Set(prefixes));
}

function buildSkillPolicyFromMeta(meta = {}) {
    const allowedTools = normalizeAllowedTools(meta['allowed-tools'] || meta.allowedTools);
    const allowedCommandPrefixes = extractAllowedCommandPrefixes(allowedTools);

    return {
        allowedTools,
        allowedCommandPrefixes,
        enforceAllowedCommands: allowedCommandPrefixes.length > 0
    };
}

function getSkillPolicy(skillDoc) {
    if (!skillDoc) {
        return { allowedTools: [], allowedCommandPrefixes: [], enforceAllowedCommands: false };
    }

    // Prefer SKILL.md frontmatter from rawFiles to avoid stale DB metadata.
    let meta = {};
    const rawFiles = skillDoc.rawFiles instanceof Map ? Object.fromEntries(skillDoc.rawFiles) : (skillDoc.rawFiles || {});
    const skillMd = rawFiles['SKILL.md'] || rawFiles['skill.md'];
    if (skillMd) {
        try {
            const parsed = parseSkill(skillMd);
            meta = parsed?.meta || {};
        } catch (err) {
            meta = {};
        }
    }

    return buildSkillPolicyFromMeta(meta);
}

module.exports = {
    getSkillPolicy,
    buildSkillPolicyFromMeta,
    extractAllowedCommandPrefixes
};

