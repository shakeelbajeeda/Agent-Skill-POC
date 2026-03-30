const SkillFetcher = require('./SkillFetcher');
const { parseAgent } = require('./AgentParser');
const Agent = require('../models/Agent');
const User = require('../models/User');

/**
 * Orchestrates persona installation from various sources
 */
class AgentInstaller {
    /**
     * @param {string} userId 
     * @param {string} source github:owner/repo, https://..., etc.
     */
    static async install(userId, source) {
        console.log(`[PersonaInstaller] Installing persona for user ${userId} from ${source}...`);

        // 1. Fetch raw files
        const { files: rawFiles } = await SkillFetcher.fetch(source);

        // 2. Validate and Parse
        const getFile = (name) => {
            if (rawFiles.has(name)) return rawFiles.get(name);
            const target = String(name || '').toLowerCase();
            for (const [k, v] of rawFiles.entries()) {
                if (String(k || '').toLowerCase() === target) return v;
            }
            return '';
        };

        const personaFiles = {
            "agents.md": getFile('agents.md'),
            "tools.md": getFile('tools.md'),
            "identity.md": getFile('identity.md'),
            "user.md": getFile('user.md'),
            "memory.md": getFile('memory.md'),
            "soul.md": getFile('soul.md')
        };

        // 2. Parse the files into Agent structured data
        // (Just validating standard format here if needed)
        const parsed = parseAgent(personaFiles);

        // 3. Save to Agent model
        const agentData = {
            userId,
            source,
            sourceType: 'github',
            files: personaFiles, // Unparsed raw files object
            meta: {
                name: parsed?.identity?.name || "Installed Agent",
                description: "Downloaded from Clawhub"
            },
            active: true
        };

        // Deactivate other agents for this user
        await Agent.updateMany({ userId }, { active: false });

        const newAgent = new Agent(agentData);
        await newAgent.save();

        // Update User's active agentId
        await User.findOneAndUpdate({ userId }, { agentId: newAgent._id });

        return newAgent;
    }
}

module.exports = AgentInstaller;
