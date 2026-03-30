const mongoose = require('mongoose');

const taskSchema = new mongoose.Schema({
    userId: { type: String, required: true },
    agentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Agent' },
    conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation' },
    status: { type: String, enum: ['pending', 'running', 'completed', 'failed'], default: 'pending' },
    cancellationRequested: { type: Boolean, default: false },
    cancelledAt: { type: Date, default: null },
    message: { type: String, required: true }, // The user's initial prompt
    selectedSkill: { type: String }, // Skill pre-selected by the server
    initialReply: { type: String }, // Initial thought/reply from the server
    history: { type: Array, default: [] }, // The LLM history for this specific execution
    uploadedFiles: [{
        name: String, // Internal unique filename
        originalName: String, // Original filename from user
        path: String // Full path on server
    }],
    artifacts: [{
        name: String,
        originalName: String,
        path: String,
        contentType: String
    }],
    steps: [{
        thought: String,
        thoughtObj: mongoose.Schema.Types.Mixed,
        command: String,
        output: String,
        status: String,
        timestamp: { type: Date, default: Date.now }
    }],
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model('Task', taskSchema);
