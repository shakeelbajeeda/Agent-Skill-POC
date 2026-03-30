const yaml = require('js-yaml');

/**
 * Parses a SKILL.md file (YAML frontmatter + Markdown body)
 * @param {string} content 
 * @returns {Object} { meta, body, usageInstructions }
 */
function parseSkill(content) {
    if (!content) return null;

    const regex = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/;
    const match = content.match(regex);

    if (!match) {
        return {
            meta: {},
            body: content,
            usageInstructions: content
        };
    }

    const yamlContent = match[1];
    const markdownBody = match[2];

    try {
        const meta = yaml.load(yamlContent);
        return {
            meta,
            body: markdownBody,
            usageInstructions: markdownBody.trim()
        };
    } catch (e) {
        console.error('[SkillParser] YAML Error:', e);
        return {
            meta: {},
            body: markdownBody,
            usageInstructions: markdownBody.trim()
        };
    }
}

module.exports = {
    parseSkill
};
