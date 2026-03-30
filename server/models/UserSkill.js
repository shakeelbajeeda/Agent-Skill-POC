const mongoose = require('mongoose');

const userSkillSchema = new mongoose.Schema({
    userId: { type: String, required: true },
    name: { type: String, required: true },
    description: { type: String },
    emoji: { type: String },
    source: { type: String }, // github:clawhub/jina-reader
    sourceType: { type: String, enum: ['github', 'npm', 'url', 'upload', 'manual'] },

    // Dependencies extracted from SKILL.md
    deps: {
        bins: [{ type: String }],
        pip: [{ type: String }],
        npm: [{ type: String }]
    },

    primaryEnv: { type: String }, // Primary API key required
    envVars: [{ type: String }], // List of all expected env vars

    scripts: [{ type: String }], // List of script names
    entrypoint: { type: String },
    runtime: { type: String, enum: ['bash', 'python', 'node'] },

    // Inline storage of all skill files
    // Key is relative path (e.g. "SKILL.md", "scripts/reader.sh")
    rawFiles: { type: mongoose.Schema.Types.Mixed, default: {} },

    localPath: { type: String }, // Path on the server's filesystem

    usageInstructions: { type: String }, // The Markdown body of SKILL.md for the LLM

    enabled: { type: Boolean, default: true },
    installedAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model('UserSkill', userSkillSchema);
