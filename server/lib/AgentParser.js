const yaml = require('js-yaml');

/**
 * Parses persona markdown files (agents.md, tools.md, identity.md, user.md, memory.md, soul.md)
 * @param {Object} files { "agents.md": content, ... }
 * @returns {Object} { identity, agents, tools, meta }
 */
function parseAgent(filesObj) {
    const result = {
        identity: "",
        agents: "",
        tools: "",
        user: "",
        memory: "",
        soul: "",
        meta: {}
    };

    if (!filesObj) return result;

    for (const [filename, content] of Object.entries(filesObj)) {
        if (!content) continue;

        const regex = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/;
        const match = content.match(regex);

        let body = content;
        let fileMeta = {};

        if (match) {
            try {
                fileMeta = yaml.load(match[1]);
                body = match[2];
            } catch (e) {
                console.error(`[PersonaParser] YAML Error in ${filename}:`, e);
            }
        }

        // Merge metadata
        result.meta = { ...result.meta, ...fileMeta };

        // Map files to specific categories
        const lower = String(filename || '').toLowerCase();
        if (lower === 'identity.md') result.identity = body.trim();
        else if (lower === 'agents.md') result.agents = body.trim();
        else if (lower === 'tools.md') result.tools = body.trim();
        else if (lower === 'user.md') result.user = body.trim();
        else if (lower === 'memory.md') result.memory = body.trim();
        else if (lower === 'soul.md') result.soul = body.trim();
    }

    return result;
}

module.exports = {
    parseAgent
};
