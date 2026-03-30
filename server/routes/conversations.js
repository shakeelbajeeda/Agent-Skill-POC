const express = require('express');
const router = express.Router();
const Conversation = require('../models/Conversation');

// GET /api/conversations - List all conversations for a user
router.get('/', async (req, res) => {
    try {
        const userId = req.user.userId;

        const conversations = await Conversation.find({ userId })
            .select('_id title updatedAt')
            .sort({ updatedAt: -1 });

        res.json(conversations);
    } catch (error) {
        console.error('[ConversationsRoute] Error fetching history:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// GET /api/conversations/:id - Get a specific conversation
router.get('/:id', async (req, res) => {
    try {
        const userId = req.user.userId;

        const conversation = await Conversation.findOne({ _id: req.params.id, userId });

        if (!conversation) {
            return res.status(404).json({ error: 'Conversation not found or belongs to another user' });
        }

        res.json(conversation);
    } catch (error) {
        console.error('[ConversationsRoute] Error fetching conversation:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// DELETE /api/conversations/:id - Delete a conversation
router.delete('/:id', async (req, res) => {
    try {
        const userId = req.user.userId;
        const result = await Conversation.findOneAndDelete({ _id: req.params.id, userId });
        if (!result) {
            return res.status(404).json({ error: 'Conversation not found' });
        }
        res.json({ success: true });
    } catch (error) {
        console.error('[Conversations] Error deleting:', error);
        res.status(500).json({ error: 'Failed to delete conversation' });
    }
});

// DELETE /api/conversations - Delete all conversations for a user
router.delete('/', async (req, res) => {
    try {
        const userId = req.user.userId;
        const result = await Conversation.deleteMany({ userId });
        res.json({ success: true, deletedCount: result.deletedCount || 0 });
    } catch (error) {
        console.error('[Conversations] Error clearing all:', error);
        res.status(500).json({ error: 'Failed to clear conversations' });
    }
});

module.exports = router;
