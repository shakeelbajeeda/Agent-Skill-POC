const axios = require('axios');
const nodeCrypto = require('crypto');
const User = require('../models/User');
const crypto = require('./crypto');

const FLY_API_BASE = 'https://api.machines.dev/v1';
const FLY_APP_NAME = process.env.FLY_APP_NAME;
const FLY_API_TOKEN = process.env.FLY_API_TOKEN;
const FLY_MACHINE_CPU_KIND = process.env.FLY_MACHINE_CPU_KIND || 'shared';
const FLY_MACHINE_CPUS = Number(process.env.FLY_MACHINE_CPUS || 2);
const FLY_MACHINE_MEMORY_MB = Number(process.env.FLY_MACHINE_MEMORY_MB || 2048);

const flyClient = axios.create({
    baseURL: `${FLY_API_BASE}/apps/${FLY_APP_NAME}`,
    headers: {
        'Authorization': `Bearer ${FLY_API_TOKEN}`,
        'Content-Type': 'application/json'
    }
});

/**
 * Manages the Fly.io Machine lifecycle for each user.
 */
class FlyManager {
    static getStartInflightMap() {
        if (!this._startInflight) this._startInflight = new Map();
        return this._startInflight;
    }
    /**
     * Persistent mode for "no volumes" strategy:
     * keep one machine per user and avoid destructive auto-cleanups.
     * Default ON unless explicitly disabled.
     */
    static isPersistentNoVolumesMode() {
        return String(process.env.PERSISTENT_NO_VOLUMES || 'true').toLowerCase() !== 'false';
    }

    static isMachineNotFoundError(err) {
        return err?.response?.status === 404;
    }
    /**
     * Retrieves the machine for a user, or creates/starts one if needed.
     */
    static async getOrCreateMachine(userId, taskId = null) {
        let user = await User.findOne({ userId });
        if (!user) {
            user = new User({ userId });
            await user.save();
        }

        // 1. Try the stored machineId first
        if (user.machineId) {
            try {
                const status = await this.getMachineStatus(user.machineId);
                if (status && status.state !== 'destroyed') {
                    const result = await this.handleExistingMachine(user, status, taskId);
                    if (result) return result;
                    // null means unrecoverable — fall through to discovery/create
                }
            } catch (err) {
                if (this.isMachineNotFoundError(err)) {
                    console.warn(`[FlyManager] Stored machine ${user.machineId} no longer exists (404). Clearing reference and rediscovering...`);
                    // Only clear on hard 404; any other failure may be transient and should not risk data loss.
                    user.machineId = null;
                    user.machineState = 'stopped';
                    await user.save();
                    // Fall through to discovery
                } else {
                    console.warn(`[FlyManager] Stored machine ${user.machineId} had non-404 lifecycle error; preserving machine binding: ${err.message}`);
                    throw err;
                }
            }
        }

        // 2. Proactive Discovery: Search Fly.io for ANY machine belonging to this user
        console.log(`[FlyManager] Proactively searching Fly.io for existing machines for user ${userId}...`);
        const discovered = await this.findUserMachine(userId);
        if (discovered) {
            console.log(`[FlyManager] Discovered existing machine ${discovered.id} for user ${userId} via Fly.io API.`);
            user.machineId = discovered.id;
            await user.save();
            const result = await this.handleExistingMachine(user, discovered, taskId);
            if (result) return result;
        }

        // 3. Create a new machine if none exists
        // 4. If we have a taskId, we need to handover (Note: handleExistingMachine already does this if we add it there)
        return await this.createMachine(user, taskId);
    }

    /**
     * Handover a task to a running sandbox machine via API.
     * This avoids updating Fly.io environment variables which would wipe the machine.
     */
    static async handoverTaskToSandbox(machineId, userId, taskId) {
        const baseUrl = this.getMachineUrl(machineId);
        const serverUrl = process.env.AGENT_SERVER_URL;
        const token = process.env.SANDBOX_AUTH_TOKEN || 'local-dev-token';

        console.log(`[FlyManager] Handing over task ${taskId} to machine ${machineId}...`);

        // Retry handover for transient Fly proxy/routing delays.
        // IMPORTANT: don't clear machineId on 404 here; that recreates machines and breaks persisted state.
        const attempts = 3;
        let lastErr = null;
        for (let i = 1; i <= attempts; i++) {
            try {
                const response = await axios.post(`${baseUrl}/api/machine/task`, {
                    taskId, userId, serverUrl
                }, {
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${token}`,
                        'Fly-Force-Instance-Id': machineId
                    },
                    timeout: 10000
                });

                console.log(`[FlyManager] Task ${taskId} successfully handed over to machine ${machineId}.`);
                return response.data;
            } catch (err) {
                lastErr = err;
                const status = err.response?.status;
                console.warn(`[FlyManager] Task handover attempt ${i}/${attempts} failed for ${machineId}: ${err.message}`);

                // Fast-fail for auth errors; these won't recover with retries.
                if (status === 401 || status === 403) break;

                if (i < attempts) {
                    await new Promise(r => setTimeout(r, 1500 * i));
                }
            }
        }

        const wrapped = new Error(`Task handover failed: ${lastErr?.message || 'unknown error'}`);
        wrapped.status = lastErr?.response?.status || null;
        throw wrapped;
    }

    /**
     * Ask sandbox to cancel the currently running task process.
     */
    static async cancelTaskOnSandbox(machineId, taskId) {
        const baseUrl = this.getMachineUrl(machineId);
        const token = process.env.SANDBOX_AUTH_TOKEN || 'local-dev-token';
        const response = await axios.post(`${baseUrl}/api/machine/task/cancel`, { taskId }, {
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`,
                'Fly-Force-Instance-Id': machineId
            },
            timeout: 10000
        });
        return response.data;
    }

    /**
     * Refresh workspace files (skills/agent/env) on a running sandbox.
     * Used for terminal/desktop opens where no task handover occurs.
     */
    static async provisionSandboxWorkspace(machineId, userId) {
        const baseUrl = this.getMachineUrl(machineId);
        const token = process.env.SANDBOX_AUTH_TOKEN || 'local-dev-token';
        const serverUrl = process.env.AGENT_SERVER_URL;

        const attempts = 3;
        let lastErr = null;

        for (let i = 1; i <= attempts; i++) {
            try {
                const response = await axios.post(`${baseUrl}/provision`, {
                    userId,
                    serverUrl
                }, {
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${token}`,
                        'Fly-Force-Instance-Id': machineId
                    },
                    timeout: 15000
                });
                return response.data;
            } catch (err) {
                lastErr = err;
                const status = err.response?.status;
                console.warn(`[FlyManager] Workspace provision attempt ${i}/${attempts} failed for ${machineId}: ${err.message}`);
                if (status === 401 || status === 403) break;
                if (i < attempts) {
                    await new Promise(r => setTimeout(r, 1200 * i));
                }
            }
        }

        throw new Error(`Sandbox workspace provision failed: ${lastErr?.message || 'unknown error'}`);
    }

    static buildUserRuntimeEnv(user) {
        const normalVars = Object.fromEntries(user?.envVars || new Map());
        let sensitiveVars = {};
        if (user?.encryptedEnvVars) {
            try {
                sensitiveVars = JSON.parse(crypto.decrypt(user.encryptedEnvVars) || '{}');
            } catch (err) {
                console.warn(`[FlyManager] Failed to decrypt sensitive env vars for ${user?.userId}: ${err.message}`);
            }
        }
        const merged = { ...normalVars, ...sensitiveVars };
        const cleaned = {};
        for (const [key, value] of Object.entries(merged)) {
            if (value === null || value === undefined) continue;
            const normalizedKey = String(key || '').trim();
            if (!normalizedKey) continue;
            cleaned[normalizedKey] = String(value);
        }
        return cleaned;
    }

    static hashEnvVars(envVars) {
        const ordered = Object.keys(envVars || {})
            .sort()
            .reduce((acc, key) => {
                acc[key] = envVars[key];
                return acc;
            }, {});
        return nodeCrypto.createHash('sha256').update(JSON.stringify(ordered)).digest('hex');
    }

    static async syncUserEnvToSandbox(machineId, user, options = {}) {
        const waitForReady = options.waitForReady !== false;
        if (!machineId || !user) return { synced: false, reason: 'missing_machine_or_user' };

        const envVars = this.buildUserRuntimeEnv(user);
        const nextHash = this.hashEnvVars(envVars);
        const force = options.force === true;
        const changed = user.machineEnvHash !== nextHash;

        if (!force && !changed) {
            return { synced: false, reason: 'no_env_diff', envHash: nextHash };
        }

        if (waitForReady) {
            const ready = await this.waitForSandboxReady(machineId, options.readyTimeoutMs || 45000);
            if (!ready) {
                return { synced: false, reason: 'sandbox_not_ready', envHash: user.machineEnvHash };
            }
        }

        const machineUrl = this.getMachineUrl(machineId);
        await axios.post(`${machineUrl}/sync-env`,
            { envVars },
            {
                headers: {
                    'Authorization': `Bearer ${process.env.SANDBOX_AUTH_TOKEN || 'local-dev-token'}`,
                    'Fly-Force-Instance-Id': machineId
                },
                timeout: 12000
            }
        );

        await User.updateOne({ _id: user._id }, { machineEnvHash: nextHash });
        user.machineEnvHash = nextHash;
        return { synced: true, reason: changed ? 'env_diff_synced' : 'forced', envHash: nextHash };
    }

    /**
     * Helper to handle an existing machine (start it if stopped, update env if needed)
     */
    static async handleExistingMachine(user, status, taskId) {
        const machineId = status.id;
        console.log(`[FlyManager] Syncing machine ${machineId} (state: ${status.state}) for user ${user.userId}`);

        if (status.state === 'started' || status.state === 'starting') {
            user.machineState = 'running';
            user.machineId = machineId;
            await user.save();
            try {
                await this.syncUserEnvToSandbox(machineId, user, { waitForReady: true });
            } catch (err) {
                console.warn(`[FlyManager] Runtime env sync skipped for active machine ${machineId}: ${err.message}`);
            }
            return status;
        }

        if (['stopped', 'stopping', 'created', 'suspended'].includes(status.state)) {
            console.log(`[FlyManager] Starting existing machine ${machineId}...`);
            await this.startMachine(machineId);
            await this.waitForMachine(machineId, 'started');
            const finalStatus = await this.getMachineStatus(machineId);
            user.machineId = machineId;
            user.machineState = ['started', 'starting'].includes(finalStatus.state) ? 'running' : 'booting';
            await user.save();
            try {
                // Fresh boot from stopped/suspended may lose runtime exports; always push env.
                await this.syncUserEnvToSandbox(machineId, user, { waitForReady: true, force: true });
            } catch (err) {
                console.warn(`[FlyManager] Runtime env sync failed after start for ${machineId}: ${err.message}`);
            }

            // Handover task if provided
            if (taskId) {
                // We need to wait for the Sandbox API to be ready before handing over
                // This is a bit tricky since FlyManager doesn't have the waitForSandboxReady logic
                // For now, we'll let the router handle the handover after it waits for readiness
                // but we store the intent.
            }

            return finalStatus;
        }

        // Transient states (replacing, updating, preparing) — wait for it to settle
        if (['replacing', 'updating', 'preparing'].includes(status.state)) {
            console.log(`[FlyManager] Machine ${machineId} is in transient state "${status.state}". Waiting for it to settle...`);
            await this.waitForMachineSettled(machineId);
            const settledStatus = await this.getMachineStatus(machineId);
            return await this.handleExistingMachine(user, settledStatus, taskId);
        }

        // Truly destroyed — fall through to create
        console.warn(`[FlyManager] Machine ${machineId} in unrecoverable state: ${status.state}. Will create new.`);
        return null;
    }

    /**
     * Lists all machines for the app.
     */
    static async listMachines() {
        const response = await flyClient.get('/machines');
        return response.data;
    }

    /**
     * Finds a machine belonging to a specific user by checking env vars.
     * STRICT: If multiple machines are found, destroy the extras.
     */
    static async findUserMachine(userId) {
        const machines = await this.listMachines();
        // Machines belonging to our system should have USER_ID env var or name match
        const userMachines = machines.filter(m =>
            m.state !== 'destroyed' &&
            (m.config?.env?.USER_ID === userId || m.name?.includes(`agent-sandbox-${userId}-`))
        );

        if (userMachines.length === 0) return null;

        // Sort by updated_at descending to keep the freshest one
        userMachines.sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));

        const primary = userMachines[0];

        // Duplicate handling:
        // - Persistent mode: keep extras untouched (manual cleanup) to avoid accidental state loss.
        // - Non-persistent mode: destroy extras aggressively.
        if (userMachines.length > 1) {
            if (this.isPersistentNoVolumesMode()) {
                console.warn(
                    `[FlyManager] Persistent mode enabled: found ${userMachines.length} machines for ${userId}. ` +
                    `Keeping duplicates to avoid accidental state loss. Primary=${primary.id}.`
                );
            } else {
                console.log(`[FlyManager] Strict Cleanup: Found ${userMachines.length} machines for ${userId}. Destroying ${userMachines.length - 1} duplicates...`);
                for (let i = 1; i < userMachines.length; i++) {
                    const extraId = userMachines[i].id;
                    console.log(`[FlyManager] Destroying duplicate machine ${extraId} for user ${userId}`);
                    this.destroyMachine(extraId).catch(err => {
                        console.error(`[FlyManager] Failed to destroy duplicate ${extraId}:`, err.message);
                    });
                }
            }
        }

        return primary;
    }

    /**
     * Creates a new Fly Machine for the user.
     */
    static async createMachine(user, taskId = null) {
        // Double check one last time before actual creation to prevent racing conditions
        const existing = await this.findUserMachine(user.userId);
        if (existing) {
            console.log(`[FlyManager] createMachine aborted: found existing ${existing.id} during final check.`);
            return await this.handleExistingMachine(user, existing, taskId);
        }

        // Minimal env: Just enough to call home for bootstrap
        const env = {
            USER_ID: user.userId,
            AGENT_SERVER_URL: process.env.AGENT_SERVER_URL,
            SANDBOX_AUTH_TOKEN: process.env.SANDBOX_AUTH_TOKEN || 'local-dev-token',
            MACHINE_IDLE_TIMEOUT_MINUTES: process.env.MACHINE_IDLE_TIMEOUT_MINUTES || '2'
        };

        try {
            const response = await flyClient.post('/machines', {
                name: `agent-sandbox-${user.userId}-${Date.now()}`,
                config: {
                    image: `registry.fly.io/${FLY_APP_NAME}:latest`,
                    env: env,
                    metadata: {
                        "fly_process_group": "app"
                    },
                    guest: {
                        cpu_kind: FLY_MACHINE_CPU_KIND,
                        cpus: FLY_MACHINE_CPUS,
                        memory_mb: FLY_MACHINE_MEMORY_MB
                    },
                    restart: {
                        policy: 'no'
                    },
                    services: [
                        {
                            internal_port: 8080,
                            protocol: "tcp",
                            ports: [
                                { port: 80, handlers: ["http"] },
                                { port: 443, handlers: ["tls", "http"] }
                            ]
                        },
                        {
                            internal_port: 6080,
                            protocol: "tcp",
                            ports: [
                                { port: 6080, handlers: ["tls", "http"] }
                            ]
                        },
                        {
                            internal_port: 7681,
                            protocol: "tcp",
                            ports: [
                                { port: 7681, handlers: ["tls", "http"] }
                            ]
                        }
                    ],
                    auto_destroy: false
                }
            });

            const machineId = response.data.id;
            console.log(`[FlyManager] Created machine: ${machineId}`);

            user.machineId = machineId;
            user.machineState = 'booting';
            await user.save();

            const finalStatus = await this.waitForMachine(machineId, 'started');
            user.machineState = ['started', 'starting'].includes(finalStatus.state) ? 'running' : 'booting';
            await user.save();
            try {
                await this.syncUserEnvToSandbox(machineId, user, { waitForReady: true, force: true });
            } catch (err) {
                console.warn(`[FlyManager] Runtime env sync failed after create for ${machineId}: ${err.message}`);
            }
            return finalStatus;
        } catch (err) {
            const msg = this.extractErrorMessage(err);
            console.error(`[FlyManager] Machine Creation Failed: ${msg}`);
            throw new Error(`Fly.io Machine Creation Failed: ${msg}`);
        }
    }

    static async startMachine(machineId) {
        const inflight = this.getStartInflightMap();
        if (inflight.has(machineId)) return inflight.get(machineId);

        const startPromise = (async () => {
            const maxAttempts = 5;
            for (let attempt = 1; attempt <= maxAttempts; attempt++) {
                try {
                    // State-aware guard to avoid redundant start calls.
                    const current = await this.getMachineStatus(machineId);
                    if (current.state === 'started' || current.state === 'starting') {
                        await User.updateOne({ machineId }, { machineState: 'running' });
                        return true;
                    }

                    // Transitional states may reject /start with 412 until settled.
                    if (['suspending', 'stopping', 'replacing', 'updating', 'preparing'].includes(current.state)) {
                        const delayMs = Math.min(3500, 600 * attempt);
                        console.warn(`[FlyManager] Machine ${machineId} in transient state "${current.state}", waiting ${delayMs}ms before retrying start...`);
                        await new Promise(r => setTimeout(r, delayMs));
                        continue;
                    }

                    await flyClient.post(`/machines/${machineId}/start`);
                    await User.updateOne({ machineId }, { machineState: 'running' });
                    return true;
                } catch (err) {
                    const statusCode = err.response?.status;
                    const msg = this.extractErrorMessage(err);
                    const lowered = String(msg || '').toLowerCase();
                    const retryable = statusCode === 412 ||
                        lowered.includes('rate limit') ||
                        lowered.includes('still attempting to start') ||
                        lowered.includes('precondition');

                    // If Fly says it's already in startup flow, treat as non-fatal.
                    if (lowered.includes('still attempting to start')) {
                        return true;
                    }

                    // 412 during resume/start is often transient; re-check state first.
                    if (statusCode === 412) {
                        try {
                            const latest = await this.getMachineStatus(machineId);
                            if (latest.state === 'started' || latest.state === 'starting') {
                                await User.updateOne({ machineId }, { machineState: 'running' });
                                return true;
                            }
                        } catch (stateErr) {
                            // Ignore status refresh failures and continue retry flow.
                        }
                    }

                    if (!retryable || attempt === maxAttempts) {
                        console.error(`[FlyManager] Machine Start Failed: ${msg}`);
                        throw new Error(`Fly.io Machine Start Failed: ${msg}`);
                    }

                    const delayMs = 400 * Math.pow(2, attempt - 1);
                    console.warn(`[FlyManager] Start retry ${attempt}/${maxAttempts} for ${machineId}: ${msg}`);
                    await new Promise(r => setTimeout(r, delayMs));
                }
            }
            return true;
        })();

        inflight.set(machineId, startPromise);
        try {
            return await startPromise;
        } finally {
            inflight.delete(machineId);
        }
    }

    /**
     * Updates an existing machine's environment variables.
     * Uses skip_launch: true to prevent the update from auto-starting the machine.
     */
    static async updateMachineEnv(machineId, newEnv) {
        const status = await this.getMachineStatus(machineId);
        const updatedConfig = {
            ...status.config,
            env: {
                ...status.config.env,
                ...newEnv
            }
        };

        // Update machine config — skip_launch prevents auto-reboot (which causes 412 on subsequent start)
        await flyClient.post(`/machines/${machineId}`, {
            config: updatedConfig,
            skip_launch: true
        });
        console.log(`[FlyManager] Machine ${machineId} config updated with new ENV.`);
    }

    static async getMachineStatus(machineId) {
        const response = await flyClient.get(`/machines/${machineId}`);
        return response.data;
    }

    static async waitForMachine(machineId, targetState, timeout = 120000) {
        const start = Date.now();
        let pollDelayMs = 1000;
        while (Date.now() - start < timeout) {
            try {
                const status = await this.getMachineStatus(machineId);
                if (status.state === targetState) return status;

                // If target is started and machine is already in "starting", don't hammer API.
                if (targetState === 'started' && status.state === 'starting') {
                    pollDelayMs = Math.min(3000, pollDelayMs + 500);
                } else {
                    pollDelayMs = 1000;
                }
            } catch (err) {
                const msg = String(this.extractErrorMessage(err) || '').toLowerCase();
                if (msg.includes('rate limit')) {
                    pollDelayMs = Math.min(4000, Math.max(pollDelayMs, 1500));
                } else {
                    throw err;
                }
            }
            await new Promise(r => setTimeout(r, pollDelayMs));
        }
        const latestStatus = await this.getMachineStatus(machineId);
        if (targetState === 'started' && ['starting', 'created', 'preparing'].includes(latestStatus.state)) {
            console.warn(`[FlyManager] Machine ${machineId} still booting after ${timeout}ms (state: ${latestStatus.state}). Continuing in booting state.`);
            return latestStatus;
        }
        throw new Error(`Timeout waiting for machine ${machineId} to reach ${targetState}`);
    }

    /**
     * Waits for a machine to leave transient states using the Fly.io native wait API.
     * This is much more reliable than polling — the server holds the request until settled.
     */
    static async waitForMachineSettled(machineId, timeout = 30) {
        try {
            // Use Fly.io's native wait endpoint — blocks until the machine reaches 'stopped'
            await flyClient.get(`/machines/${machineId}/wait?state=stopped&timeout=${timeout}`);
            console.log(`[FlyManager] Machine ${machineId} confirmed settled (stopped) via wait API.`);
        } catch (err) {
            // Fallback: poll manually if the wait API fails
            // console.debug(`[FlyManager] Wait API failed (${err.message}), falling back to polling...`);
            const transientStates = ['replacing', 'updating', 'preparing', 'stopping'];
            const start = Date.now();
            while (Date.now() - start < timeout * 1000) {
                const status = await this.getMachineStatus(machineId);
                if (!transientStates.includes(status.state)) {
                    console.log(`[FlyManager] Machine ${machineId} settled to state: ${status.state}`);
                    return status;
                }
                await new Promise(r => setTimeout(r, 2000));
            }
            throw new Error(`Timeout waiting for machine ${machineId} to settle`);
        }
    }

    static async stopMachine(machineId) {
        try {
            await flyClient.post(`/machines/${machineId}/stop`, {
                signal: 'SIGINT'
            });
            await User.updateOne({ machineId }, { machineState: 'stopped' });
        } catch (err) {
            console.error(`[FlyManager] Failed to stop machine ${machineId}:`, err.message);
        }
    }

    static async suspendMachine(machineId) {
        try {
            // Pre-check state to avoid unnecessary suspend requests and rate-limit churn.
            const status = await this.getMachineStatus(machineId);
            if (status.state === 'suspended') {
                await User.updateOne({ machineId }, { machineState: 'suspended' });
                return true;
            }
            if (status.state === 'suspending') {
                // Already in-flight; wait for final suspended state.
                await flyClient.get(`/machines/${machineId}/wait?state=suspended&timeout=30`);
                await User.updateOne({ machineId }, { machineState: 'suspended' });
                return true;
            }

            await flyClient.post(`/machines/${machineId}/suspend`);
            // Confirm snapshot suspension completed before updating DB status.
            await flyClient.get(`/machines/${machineId}/wait?state=suspended&timeout=30`);
            await User.updateOne({ machineId }, { machineState: 'suspended' });
            return true;
        } catch (err) {
            console.error(`[FlyManager] Failed to suspend machine ${machineId}:`, err.message);
            return false;
        }
    }

    /**
     * Used by skillExecutor and other services to get the target URL for a machine.
     * In production/external mode, we hit the public Fly.io proxy.
     * Specific machines are targeted using the 'Fly-Force-Instance-Id' header.
     */
    static getMachineUrl(machineId) {
        // Return the public app URL. The specific machine is routed via headers.
        return `https://${FLY_APP_NAME}.fly.dev`;
    }

    /**
     * Returns the internal URL for machine-to-machine communication inside Fly.io.
     */
    static getInternalMachineUrl(machineId) {
        return `http://${machineId}.vm.${FLY_APP_NAME}.internal:8080`;
    }

    /**
     * Extracts a descriptive error message from an Axios error.
     */
    static extractErrorMessage(err) {
        const status = err?.response?.status;
        const body = err?.response?.data;
        if (status && body) {
            const detail = typeof body === 'string' ? body : JSON.stringify(body);
            return `${err.message} (status ${status}) ${detail}`;
        }
        if (status) {
            return `${err.message} (status ${status})`;
        }
        return err.message;
    }

    static async destroyMachine(machineId) {
        try {
            // Force destroy even if running? Or stop first? Fly API allows force=true
            await flyClient.delete(`/machines/${machineId}?kill=true`);
            console.log(`[FlyManager] Machine ${machineId} destroyed.`);
        } catch (err) {
            console.error(`[FlyManager] Error destroying machine ${machineId}:`, err.message);
        }
    }

    /**
     * Wait for Sandbox API readiness (Express server on port 8080).
     */
    static async waitForSandboxReady(machineId, timeoutMs = 60000) {
        const baseUrl = this.getMachineUrl(machineId);
        const start = Date.now();
        const interval = 2000;

        while (Date.now() - start < timeoutMs) {
            try {
                const res = await axios.get(`${baseUrl}/health`, {
                    headers: { 'Fly-Force-Instance-Id': machineId },
                    timeout: 4000
                });
                if (res.status === 200) {
                    console.log(`[FlyManager] Sandbox ${machineId} API is ready.`);
                    return true;
                }
            } catch (err) {
                // Ignore errors during boot
            }
            await new Promise(r => setTimeout(r, interval));
        }
        return false;
    }
}

module.exports = FlyManager;
