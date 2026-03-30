<template>
  <div class="shell-page">
    <header class="shell-header">
      <div class="header-left">
        <router-link to="/" class="back-btn" title="Back to Chat">
          <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none"><polyline points="15 18 9 12 15 6"/></svg>
        </router-link>
        <svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" stroke-width="2" fill="none">
          <polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>
        </svg>
        <h1>Interactive Shell</h1>
      </div>
      <div class="header-right">
        <div v-if="activeMachineId" class="machine-info">
          <span class="status-indicator running"></span>
          <span class="machine-id">{{ activeMachineId }}</span>
        </div>
        <div v-else class="machine-info">
          <span :class="['status-indicator', isConnecting ? 'booting' : 'stopped']"></span>
          <span class="machine-id">{{ isConnecting ? 'Connecting...' : 'No active machine' }}</span>
        </div>
      </div>
    </header>

    <div class="terminal-container">
      <div v-if="isConnecting" class="loading-view">
        <div class="spinner"></div>
        <p>{{ connectingStatus }}</p>
      </div>
      <div v-else-if="error" class="error-view">
        <p>Error: {{ error }}</p>
        <button @click="connectShell" class="retry-btn">Retry Connection</button>
      </div>
      <template v-else-if="activeMachineId && shellUrl">
        <iframe 
          :key="iframeKey"
          :src="`${shellUrl}/?fly_force_instance_id=${activeMachineId}`"
          frameborder="0"
          class="shell-iframe"
        ></iframe>
        <button v-if="showReconnect" @click="reconnect" class="reconnect-btn">
          Connection issue? Click to reconnect
        </button>
      </template>
      <div v-else class="no-machine">
        <p>No active sandbox machine found.</p>
        <button @click="connectShell" class="retry-btn">Start Machine</button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted, onBeforeUnmount } from 'vue'

const props = defineProps({
  userId: { type: String, required: true },
  machineId: { type: String, default: null }
})

const activeMachineId = ref(null)
const isConnecting = ref(false)
const connectingStatus = ref('Connecting to your sandbox machine...')
const error = ref(null)
const shellUrl = ref('')
const iframeKey = ref(0)
const showReconnect = ref(false)
let reconnectTimer = null

const API_URL = import.meta.env.VITE_API_URL || ''

const connectShell = async () => {
    isConnecting.value = true
    error.value = null
    showReconnect.value = false
    connectingStatus.value = 'Checking machine status...'

    try {
        const authHeaders = { 'Authorization': `Bearer ${localStorage.getItem('poc_token')}` }

        // Status-first strategy: avoid repeated start calls when machine is already running/booting.
        const statusRes = await fetch(`${API_URL}/api/machine/status`, { headers: authHeaders })
        if (!statusRes.ok) throw new Error('Failed to fetch machine status')
        const statusData = await statusRes.json()

        if (statusData.machineId && ['running', 'booting'].includes(statusData.state)) {
            activeMachineId.value = statusData.machineId
            shellUrl.value = statusData.shellUrl
            connectingStatus.value = 'Machine already active, waiting for terminal service...'
            const isReady = await pollSandboxHealth()
            if (!isReady) throw new Error('Terminal service timed out. Please try again.')
        } else {
            connectingStatus.value = 'Starting your sandbox machine...'
            const res = await fetch(`${API_URL}/api/machine/start-shell`, {
                method: 'POST',
                headers: { 
                    ...authHeaders,
                    'Content-Type': 'application/json'
                }
            })
            if (!res.ok) throw new Error('Failed to start machine')
            const data = await res.json()

            shellUrl.value = data.shellUrl
            activeMachineId.value = data.machineId

            if (!data.ready) {
                connectingStatus.value = 'Machine started, waiting for terminal service...'
                const isReady = await pollSandboxHealth()
                if (!isReady) throw new Error('Terminal service timed out. Please try again.')
            }
        }
    } catch (e) {
        console.error('Shell connection failed', e)
        error.value = e.message
    } finally {
        isConnecting.value = false
        scheduleReconnectHint()
    }
}

async function pollSandboxHealth(maxAttempts = 20) {
    for (let i = 0; i < maxAttempts; i++) {
        try {
            const res = await fetch(`${API_URL}/api/machine/sandbox-health`, {
                headers: { 'Authorization': `Bearer ${localStorage.getItem('poc_token')}` }
            })
            const data = await res.json()
            if (data.ready) return true
        } catch (e) { /* retry */ }
        await new Promise(r => setTimeout(r, 1500))
    }
    return false
}

function scheduleReconnectHint() {
    if (reconnectTimer) clearTimeout(reconnectTimer)
    reconnectTimer = setTimeout(() => {
        if (activeMachineId.value) showReconnect.value = true
    }, 8000)
}

function reconnect() {
    showReconnect.value = false
    iframeKey.value++
    scheduleReconnectHint()
}

onMounted(() => {
    connectShell()
})

onBeforeUnmount(() => {
    if (reconnectTimer) clearTimeout(reconnectTimer)
})
</script>

<style scoped>
.shell-page {
  display: flex;
  flex-direction: column;
  height: 100vh;
  width: 100vw;
  background-color: #0a0a0a;
  color: #e0e0e0;
}

.shell-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 0.75rem 1.5rem;
  background-color: #161b22;
  border-bottom: 1px solid #30363d;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  color: #a5b4fc;
}

.header-left h1 {
  font-size: 1.1rem;
  font-weight: 600;
  margin: 0;
  color: #e0e0e0;
}

.back-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  color: #8b949e;
  transition: all 0.2s;
}

.back-btn:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #e0e0e0;
}

.machine-info {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  background: rgba(0, 0, 0, 0.3);
  padding: 0.4rem 0.8rem;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.1);
}

.status-indicator {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.status-indicator.running {
  background-color: #10b981;
  box-shadow: 0 0 8px rgba(16, 185, 129, 0.5);
}

.status-indicator.booting {
  background-color: #ffbd2e;
  animation: pulse 1s infinite alternate;
}

.status-indicator.stopped {
  background-color: #ef4444;
}

.machine-id {
  font-family: monospace;
  font-size: 0.8rem;
  color: #8b949e;
}

.terminal-container {
  flex: 1;
  position: relative;
  background: #000;
}

.shell-iframe {
  width: 100%;
  height: 100%;
  border: none;
}

.no-machine, .loading-view, .error-view {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: #8b949e;
  font-size: 0.95rem;
  gap: 1rem;
}

.spinner {
  width: 40px;
  height: 40px;
  border: 3px solid rgba(165, 180, 252, 0.1);
  border-top-color: #a5b4fc;
  border-radius: 50%;
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

@keyframes pulse {
  from { opacity: 0.4; transform: scale(0.95); }
  to { opacity: 1; transform: scale(1.05); }
}

.retry-btn {
  background: rgba(99, 102, 241, 0.15);
  border: 1px solid rgba(99, 102, 241, 0.3);
  color: #a5b4fc;
  padding: 0.5rem 1.25rem;
  border-radius: 8px;
  cursor: pointer;
  font-weight: 500;
  transition: all 0.2s;
}

.retry-btn:hover {
  background: rgba(99, 102, 241, 0.3);
  color: #fff;
}

.reconnect-btn {
  position: absolute;
  bottom: 1rem;
  right: 1rem;
  background: rgba(239, 68, 68, 0.15);
  border: 1px solid rgba(239, 68, 68, 0.3);
  color: #fca5a5;
  padding: 0.4rem 1rem;
  border-radius: 8px;
  cursor: pointer;
  font-size: 0.8rem;
  font-weight: 500;
  transition: all 0.2s;
  z-index: 10;
}

.reconnect-btn:hover {
  background: rgba(239, 68, 68, 0.3);
  color: #fff;
}
</style>
