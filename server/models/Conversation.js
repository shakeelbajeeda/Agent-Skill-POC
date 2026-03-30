const mongoose = require('mongoose');

const messageSchema = new mongoose.Schema({
    role: {
        type: String,
        enum: ['user', 'assistant'],
        required: true
    },
    content: {
        type: String,
        required: true
    },
    skillUsed: {
        type: String,
        default: null
    },
    agentSteps: {
        type: [mongoose.Schema.Types.Mixed],
        default: []
    },
    streamOutput: {
        type: String,
        default: ''
    },
    artifacts: [{
        name: String,
        originalName: String,
        path: String,
        contentType: String
    }],
    taskId: {
        type: String,
        default: null
    },
    timestamp: {
        type: Date,
        default: Date.now
    }
});

const conversationSchema = new mongoose.Schema({
    userId: {
        type: String,
        required: true
    },
    title: {
        type: String,
        default: 'New Conversation'
    },
    messages: [messageSchema],
    createdAt: {
        type: Date,
        default: Date.now
    },
    updatedAt: {
        type: Date,
        default: Date.now
    }
});

// Auto-update the updatedAt field and auto-generate title from first message
conversationSchema.pre('save', function () {
    this.updatedAt = new Date();

    // Auto-set title from the first user message if still default
    if (this.title === 'New Conversation' && this.messages.length > 0) {
        const firstUserMsg = this.messages.find(m => m.role === 'user');
        if (firstUserMsg) {
            this.title = firstUserMsg.content.substring(0, 80);
        }
    }
});

module.exports = mongoose.model('Conversation', conversationSchema);
