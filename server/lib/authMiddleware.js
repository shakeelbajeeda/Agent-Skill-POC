const jwt = require('jsonwebtoken');
const User = require('../models/User');

const JWT_SECRET = process.env.JWT_SECRET || 'agent-skills-poc-super-secret-key';

const authMiddleware = async (req, res, next) => {
    try {
        let token;
        const authHeader = req.headers.authorization;
        if (authHeader && authHeader.startsWith('Bearer ')) {
            token = authHeader.split(' ')[1];
        } else if (req.query && req.query.token) {
            token = req.query.token;
        }

        if (!token) {
            return res.status(401).json({ error: 'Authorization token required' });
        }

        if (token === (process.env.SANDBOX_AUTH_TOKEN || 'local-dev-token')) {
            req.user = { isMachine: true };
            return next();
        }

        const decoded = jwt.verify(token, JWT_SECRET);

        const user = await User.findById(decoded.id);
        if (!user) {
            return res.status(401).json({ error: 'User not found' });
        }

        req.user = user;
        next();
    } catch (err) {
        console.error('[AuthMiddleware] Error:', err.message);
        res.status(401).json({ error: 'Invalid or expired token' });
    }
};

module.exports = authMiddleware;
