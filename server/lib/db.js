const mongoose = require('mongoose');

async function connectDB() {
    const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/agent-skills-poc';

    try {
        await mongoose.connect(uri);
        console.log(`[DB] Connected to MongoDB at ${uri}`);
    } catch (error) {
        console.error('[DB] MongoDB connection failed:', error.message);
        process.exit(1);
    }
}

module.exports = { connectDB };
