const mongoose = require('mongoose');

const agentSchema = new mongoose.Schema({
    userId: { type: String, required: true },
    source: { type: String }, // github:clawhub/researcher-agent, upload, manual
    sourceType: { type: String, enum: ['github', 'url', 'upload', 'manual'] },

    // Inline storage of persona files
    // Use Mixed to support arbitrary keys like "identity.md"
    files: {
        type: mongoose.Schema.Types.Mixed,
        default: {}
    },
    
    // Array of skill names that are disabled for this specific persona
    // If a skill is globally enabled for the user, but its name is in this array,
    // the skill is considered disabled for this persona.
    disabledSkills: {
        type: [String],
        default: []
    },

    // Parsed metadata from frontmatter
    meta: {
        name: { type: String },
        description: { type: String },
        tags: [{ type: String }]
    },

    active: { type: Boolean, default: true },
    installedAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now }
}, {
    toObject: { virtuals: true },
    toJSON: { virtuals: true }
});

module.exports = mongoose.model('Agent', agentSchema);
