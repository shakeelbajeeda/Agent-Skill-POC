const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const User = require('../models/User');

const JWT_SECRET = process.env.JWT_SECRET || 'agent-skills-poc-super-secret-key';

// @route   POST api/auth/register
// @desc    Register a user
router.post('/register', async (req, res) => {
    const { name, email, password } = req.body;

    try {
        let user = await User.findOne({ email });
        if (user) {
            return res.status(400).json({ error: 'User already exists with this email' });
        }

        // Generate a truly unique userId (e.g. user_8d2f3a1b)
        const crypto = require('crypto');
        let userId;
        while (true) {
            userId = 'user_' + crypto.randomBytes(4).toString('hex');
            const existing = await User.findOne({ userId });
            if (!existing) break;
        }

        user = new User({
            userId,
            name,
            email,
            password
        });

        await user.save();

        const payload = { id: user._id, userId: user.userId };
        jwt.sign(payload, JWT_SECRET, { expiresIn: '7d' }, (err, token) => {
            if (err) throw err;
            res.json({
                token,
                user: {
                    id: user._id,
                    userId: user.userId,
                    name: user.name,
                    email: user.email
                }
            });
        });

    } catch (err) {
        console.error('[AuthRoute] Register Error:', err.message);
        res.status(500).json({ error: 'Server error during registration' });
    }
});

// @route   POST api/auth/login
// @desc    Authenticate user & get token
router.post('/login', async (req, res) => {
    const { email, password } = req.body;

    try {
        const user = await User.findOne({ email });
        if (!user) {
            return res.status(400).json({ error: 'Invalid credentials' });
        }

        const isMatch = await user.comparePassword(password);
        if (!isMatch) {
            return res.status(400).json({ error: 'Invalid credentials' });
        }

        const payload = { id: user._id, userId: user.userId };
        jwt.sign(payload, JWT_SECRET, { expiresIn: '7d' }, (err, token) => {
            if (err) throw err;
            res.json({
                token,
                user: {
                    id: user._id,
                    userId: user.userId,
                    name: user.name,
                    email: user.email
                }
            });
        });

    } catch (err) {
        console.error('[AuthRoute] Login Error:', err.message);
        res.status(500).json({ error: 'Server error during login' });
    }
});

module.exports = router;
