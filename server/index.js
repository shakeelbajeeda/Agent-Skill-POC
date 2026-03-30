require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { loadSkills } = require('./lib/skillLoader');
const { connectDB } = require('./lib/db');

const skillsRouter = require('./routes/skills');
const agentsRouter = require('./routes/agents');
const chatRouter = require('./routes/chat');
const conversationsRouter = require('./routes/conversations');
const userRouter = require('./routes/user');
const machineRouter = require('./routes/machine');
const authRouter = require('./routes/auth');
const authMiddleware = require('./lib/authMiddleware');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

// Public Health Check
app.get('/health', (req, res) => res.json({ status: 'ok', uptime: process.uptime() }));

// Routes
app.use('/api/auth', authRouter);

// Protected Routes
app.use('/api/skills', authMiddleware, skillsRouter);
app.use('/api/agents', authMiddleware, agentsRouter);
app.use('/api/chat', authMiddleware, chatRouter);
app.use('/api/conversations', authMiddleware, conversationsRouter);
app.use('/api/user', authMiddleware, userRouter);
app.use('/api/machine', authMiddleware, machineRouter);

async function startServer() {
    try {
        // Connect to MongoDB
        await connectDB();

        // Load skills from filesystem
        await loadSkills();

        app.listen(PORT, () => {
            console.log(`[Server] Running on port ${PORT}`);
        });
    } catch (error) {
        console.error('[Server] Failed to start:', error);
        process.exit(1);
    }
}

startServer();
