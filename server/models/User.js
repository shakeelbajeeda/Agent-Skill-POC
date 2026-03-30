const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema({
    userId: { type: String, required: true, unique: true }, // slug or username
    name: { type: String },
    email: { type: String, required: true, unique: true },
    password: { type: String, required: true },
    machineId: { type: String }, // Fly.io Machine ID
    machineState: { type: String, enum: ['stopped', 'booting', 'running', 'destroyed'], default: 'destroyed' },
    agentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Agent' },
    encryptedEnvVars: { type: String }, // AES-encrypted user API keys
    envVars: { type: Map, of: String, default: {} }, // Custom non-sensitive ENV variables
    machineEnvHash: { type: String }, // Hash of env vars last synced to sandbox runtime
    lastActive: { type: Date, default: Date.now }
});

// Hash password before saving
userSchema.pre('save', async function () {
    if (!this.isModified('password')) return;
    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
});

// Compare password method
userSchema.methods.comparePassword = async function (candidatePassword) {
    return bcrypt.compare(candidatePassword, this.password);
};

module.exports = mongoose.model('User', userSchema);
