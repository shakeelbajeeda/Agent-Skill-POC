<template>
  <div class="chat-view">
    <header class="chat-header">
      <div class="header-main">
        <div>
          <h1>AI Agent Chat</h1>
          <p>Ask anything — the agent will discover and execute skills dynamically.</p>
        </div>
        
        <div class="agent-selector" v-if="agents.length > 0">
          <label for="agent-select">Talk to:</label>
          <select id="agent-select" v-model="selectedAgentId" :disabled="loading">
            <option v-for="p in agents" :key="p.id" :value="p.id">
              {{ p.name ? p.name : 'Main' }} {{ p.active ? '(Default)' : '' }}
            </option>
          </select>
        </div>
      </div>
    </header>
    
    <div class="messages" ref="messagesContainer">
      <div v-if="messages.length === 0 && !loading" class="empty-state">
        <svg viewBox="0 0 24 24" width="48" height="48" stroke="#444" stroke-width="1.5" fill="none">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
        </svg>
        <p>Start a new conversation</p>
      </div>

      <div 
        v-for="(msg, index) in messages" 
        :key="index"
        :class="['message-wrapper', msg.role]"
      >
        <div class="message-content">
          <div v-if="msg.skillUsed" class="skill-badge">
            <svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" fill="none"><path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/></svg>
            Skill: {{ msg.skillUsed }}
          </div>
          
          <div v-if="msg.agentSteps && msg.agentSteps.length" class="thinking-process">
            <div class="thinking-header" @click="msg.isThinkingExpanded = !msg.isThinkingExpanded">
              <div class="pulse-icon" v-if="msg.isGenerating"></div>
              <svg v-else viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none"><polyline points="20 6 9 17 4 12"/></svg>
              <span>Thinking process</span>
              <svg :class="['chevron', { open: msg.isThinkingExpanded }]" viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none"><polyline points="6 9 12 15 18 9"/></svg>
            </div>
            
            <div v-if="msg.isThinkingExpanded || msg.isGenerating" class="thinking-steps">
              <div v-for="(step, i) in msg.agentSteps" :key="i" class="thought-step" :class="{ active: i === msg.agentSteps.length - 1 && msg.isGenerating }">
                <div class="step-indicator">
                  <div class="step-line" v-if="i < msg.agentSteps.length - 1"></div>
                  <div class="step-dot">
                    <svg v-if="i < msg.agentSteps.length - 1 || !msg.isGenerating" viewBox="0 0 24 24" width="10" height="10" stroke="currentColor" stroke-width="3" fill="none"><polyline points="20 6 9 17 4 12"/></svg>
                  </div>
                </div>
                <div class="step-body">
                  <div class="step-title">{{ step.title || (typeof step === 'string' ? step.replace(/<[^>]*>?/gm, '') : 'Working...') }}</div>
                  <div class="step-description" v-if="step.description">{{ step.description.replace(/<[^>]*>?/gm, '') }}</div>
                  <div class="step-action" v-if="step.command">
                    <svg viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" stroke-width="2" fill="none"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>
                    <code>{{ step.command }}</code>
                  </div>
                </div>
              </div>
            </div>
          </div>


          <div v-if="msg.skillUsed === 'browser_automation' || msg.isBrowserActive" class="vnc-container">
            <div class="vnc-header">
              <span class="vnc-title">🔴 Live Browser Feed (Sandbox VNC)</span>
            </div>
            <div :id="'vnc-' + index" class="vnc-canvas">
               <div v-if="!vncConnected[index]" class="vnc-loading">Connecting to remote desktop...</div>
            </div>
          </div>

          <div v-if="msg.role === 'user' && msg.uploadedFiles && msg.uploadedFiles.length" class="uploaded-files">
            <div v-for="(f, fi) in msg.uploadedFiles" :key="fi" class="uploaded-file-chip">
              <svg viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" stroke-width="2" fill="none"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><polyline points="13 2 13 9 20 9"/></svg>
              <span>{{ f.name }}</span>
            </div>
          </div>

          <div class="text" :class="{ 'markdown': msg.role === 'assistant' }" v-html="renderMarkdown(msg.content)"></div>
          
          <div v-if="msg.artifacts && msg.artifacts.length" class="artifacts-container">
            <div class="artifacts-title">Generated Artifacts</div>
            <div class="artifacts-list">
              <div v-for="(art, ai) in msg.artifacts" :key="ai" class="artifact-item">
                <div v-if="art.contentType && art.contentType.startsWith('image/')" class="artifact-preview">
                  <img :src="`${API_URL}/api/machine/artifact/${art.name}?taskId=${msg.taskId}&filePath=${encodeURIComponent(art.path)}&token=${getToken()}`" :alt="art.originalName" />
                </div>
                <div class="artifact-info">
                  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><polyline points="13 2 13 9 20 9"/></svg>
                  <span class="artifact-name">{{ art.originalName }}</span>
                  <a :href="`${API_URL}/api/machine/artifact/${art.name}?taskId=${msg.taskId}&filePath=${encodeURIComponent(art.path)}&download=true&token=${getToken()}`" class="artifact-download" target="_blank">
                    Download
                  </a>
                </div>
              </div>
            </div>
          </div>

          <div v-if="msg.isGenerating" class="typing" style="margin-top: 0.5rem;">
            <span></span><span></span><span></span>
            <div class="working-text">Agent is working...</div>
          </div>
        </div>
      </div>
      
    </div>
    
    <div class="chat-inputRoot">
      <div v-if="selectedFiles.length > 0" class="file-previews">
        <div v-for="(file, idx) in selectedFiles" :key="idx" class="file-tag">
          <svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" fill="none"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><polyline points="13 2 13 9 20 9"/></svg>
          <span class="file-name">{{ file.name }}</span>
          <button @click.prevent="removeFile(idx)" class="remove-file">&times;</button>
        </div>
      </div>

      <form @submit.prevent="sendMessage" class="input-form">
        <input 
          type="file" 
          ref="fileInput" 
          multiple 
          @change="handleFileChange" 
          style="display: none" 
        />
        <button type="button" @click="triggerFileInput" class="attach-btn" :disabled="loading">
          <svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" stroke-width="2" fill="none"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>
        </button>
        <input 
          v-model="inputRaw" 
          type="text" 
          placeholder="Ask me anything..."
          :disabled="loading"
        />
        <button v-if="loading && activeTaskId" type="button" class="stop-btn" @click="stopCurrentTask">
          Stop
        </button>
        <button type="submit" :disabled="loading || (!inputRaw.trim() && selectedFiles.length === 0)">
          <svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" stroke-width="2" fill="none"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
        </button>
      </form>
    </div>
  </div>
</template>

<script setup>
import { ref, nextTick, watch, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import RFB from '@novnc/novnc/core/rfb.js'

const route = useRoute()
const router = useRouter()

const emit = defineEmits(['conversation-changed'])

// Accept conversationId and userId as route props
const props = defineProps({
  conversationId: { type: String, default: null },
  userId: { type: String, required: true },
  machineId: { type: String, default: null }
})

const API_URL = import.meta.env.VITE_API_URL || ''
const getToken = () => localStorage.getItem('poc_token')

const inputRaw = ref('')
const messages = ref([])
const loading = ref(false)
const activeTaskId = ref(null)
const activeMessageIndex = ref(null)
const messagesContainer = ref(null)
const currentConversationId = ref(null)

const activeVncConnections = ref({})
const vncConnected = ref({})

const agents = ref([])
const selectedAgentId = ref(null)
const selectedFiles = ref([])
const fileInput = ref(null)

const triggerFileInput = () => {
    fileInput.value.click()
}

const handleFileChange = (e) => {
    const files = Array.from(e.target.files)
    selectedFiles.value = [...selectedFiles.value, ...files]
    e.target.value = '' // Clear input so same file can be re-selected
}

const removeFile = (idx) => {
    selectedFiles.value.splice(idx, 1)
}

const stopCurrentTask = async () => {
  if (!activeTaskId.value) return
  try {
    await fetch(`${API_URL}/api/machine/task/${activeTaskId.value}/cancel`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${localStorage.getItem('poc_token')}` }
    })
  } catch (e) {
    console.warn('Failed to request task cancellation', e)
  }
}

const fetchAgents = async () => {
  try {
    const res = await fetch(`${API_URL}/api/agents?userId=${props.userId}`, {
      headers: { 'Authorization': `Bearer ${localStorage.getItem('poc_token')}` }
    })
    if (res.ok) {
        agents.value = await res.json()
        const defaultAgent = agents.value.find(p => p.active)
        if (defaultAgent) {
            selectedAgentId.value = defaultAgent.id
        } else if (agents.value.length > 0) {
            selectedAgentId.value = agents.value[0].id
        }
    }
  } catch (e) {
      console.warn('Failed to load agents', e)
  }
}

onMounted(() => {
    fetchAgents()
})

const initVnc = async (index) => {
  if (activeVncConnections.value[index]) return;
  await nextTick();
  
  const container = document.getElementById('vnc-' + index);
  if (!container) return;
  
  console.log(`[VNC] Connecting player for message ${index} on machine ${props.machineId}...`);
  
  // Use public Fly.io URL with instance targeting header (via query param for WebSockets)
  const appDomain = 'agent-sandbox-poc-1772787435.fly.dev';
  const url = `wss://${appDomain}:6080/vnc?fly_force_instance_id=${props.machineId}`;
  
  try {
    const rfb = new RFB(container, url, {
      credentials: { password: '' }
    });
    
    rfb.scaleViewport = true;
    rfb.resizeSession = true;
    
    rfb.addEventListener('connect', () => {
      console.log(`[VNC] Connected!`);
      vncConnected.value[index] = true;
    });
    
    rfb.addEventListener('disconnect', (e) => {
      console.log(`[VNC] Disconnected`, e.detail);
      vncConnected.value[index] = false;
      delete activeVncConnections.value[index];
    });
    
    activeVncConnections.value[index] = rfb;
  } catch(e) {
    console.error("[VNC] Connection failed:", e);
  }
}

const renderMarkdown = (content) => {
  if (!content) return ''
  const redact = (text) => {
    let output = String(text)
    // Mask "Authorization: Bearer <token>" style secrets.
    output = output.replace(/(Authorization:\s*Bearer\s+)([A-Za-z0-9._\-]+)/gi, (_, prefix, token) => {
      if (!token || token.length < 16) return `${prefix}[REDACTED]`
      return `${prefix}${token.slice(0, 6)}...[REDACTED]...${token.slice(-6)}`
    })
    // Mask generic JWT-like strings (three base64url segments).
    output = output.replace(/\b([A-Za-z0-9_-]{10,})\.([A-Za-z0-9_-]{10,})\.([A-Za-z0-9_-]{10,})\b/g, (m) => {
      return `${m.slice(0, 8)}...[REDACTED]...${m.slice(-8)}`
    })
    return output
  }
  const parsed = marked.parse(redact(content))
  return DOMPurify.sanitize(parsed)
}

// Load conversation when the route changes
const loadConversation = async (id) => {
  if (!id) {
    messages.value = []
    currentConversationId.value = null
    return
  }
  try {
    const res = await fetch(`${API_URL}/api/conversations/${id}?userId=${props.userId}`, {
      headers: { 'Authorization': `Bearer ${localStorage.getItem('poc_token')}` }
    })
    
    if (res.status === 401) {
      localStorage.removeItem('poc_token')
      window.location.href = '/login'
      return
    }

    if (!res.ok) {
        throw new Error('Conversation not found or access denied')
    }

    const data = await res.json()
    currentConversationId.value = id
    messages.value = (data.messages || []).map(m => ({
      role: m.role,
      content: m.content,
      skillUsed: m.skillUsed || null,
      agentSteps: m.agentSteps || [],
      streamOutput: m.streamOutput || '',
      artifacts: m.artifacts || [],
      taskId: m.taskId || null
    }))
    
    // Attempt to set the selected persona if the first task in this conversation used one
    // (If the backend sends back the persona used. For now, we just lock the dropdown)
    
    scrollToBottom()
    
    // Check if there are any historical browser requests we can try connecting to
    messages.value.forEach((m, idx) => {
      if (m.skillUsed === 'browser_automation') {
         initVnc(idx);
      }
    });

  } catch (err) {
    console.error('Failed to load conversation:', err)
    router.replace('/')
  }
}

// Watch the route param for changes
watch(() => route.params.conversationId, (newId) => {
  if (newId) {
    loadConversation(newId)
  } else {
    messages.value = []
    currentConversationId.value = null
  }
}, { immediate: true })

// If the active user globally changes, kick us out of the current chat if we are in one
watch(() => props.userId, () => {
  messages.value = []
  currentConversationId.value = null
  if (route.params.conversationId) {
    router.replace('/')
  }
})

const scrollToBottom = async () => {
  await nextTick()
  if (messagesContainer.value) {
    messagesContainer.value.scrollTop = messagesContainer.value.scrollHeight
  }
}

const terminalBody = ref(null)
const scrollTerminal = async () => {
  await nextTick()
  if (terminalBody.value) {
    terminalBody.value.scrollTop = terminalBody.value.scrollHeight
  }
}

const sendMessage = async () => {
  const text = inputRaw.value.trim()
  if (!text && selectedFiles.value.length === 0) return
  const outgoingText = text || 'Please analyze the attached file(s).'
  const outgoingFiles = selectedFiles.value.map(f => ({ name: f.name, size: f.size, type: f.type }))
  
  messages.value.push({ role: 'user', content: outgoingText, uploadedFiles: outgoingFiles })
  inputRaw.value = ''
  
  // Add an initial placeholder for the assistant so the indicator shows up immediately
  messages.value.push({ 
      role: 'assistant', 
      content: '', 
      skillUsed: null, 
      agentSteps: [],
      streamOutput: '',
      isBrowserActive: false,
      isGenerating: true,
      artifacts: [],
      taskId: null
  })
  const currentMsgIndex = messages.value.length - 1
  activeMessageIndex.value = currentMsgIndex
  
  loading.value = true
  scrollToBottom()
  
  try {
    const formData = new FormData()
    formData.append('message', outgoingText)
    formData.append('userId', props.userId)
    
    if (selectedAgentId.value) {
        formData.append('agentId', selectedAgentId.value)
    }
    if (currentConversationId.value) {
      formData.append('conversationId', currentConversationId.value)
    }

    selectedFiles.value.forEach(file => {
        formData.append('files', file)
    })

    // Reset files immediately after starting upload
    selectedFiles.value = []

    const res = await fetch(`${API_URL}/api/chat`, {
      method: 'POST',
      headers: { 
        'Authorization': `Bearer ${localStorage.getItem('poc_token')}`
      },
      body: formData
    })
    
    if (res.status === 401) {
      localStorage.removeItem('poc_token')
      window.location.href = '/login'
      return
    }
    
    const reader = res.body.getReader()
    const decoder = new TextDecoder('utf-8')
    let done = false
    let buffer = ''

    while (!done) {
      const { value, done: readerDone } = await reader.read()
      done = readerDone

      if (value) {
        buffer += decoder.decode(value, { stream: true })
        const parts = buffer.split('\n')
        buffer = parts.pop()

        for (const part of parts) {
          if (!part.trim()) continue
          try {
            const event = JSON.parse(part)
                if (event.type === 'progress') {
                    const updatedMsg = { ...messages.value[currentMsgIndex] }
                    if (!updatedMsg.agentSteps) updatedMsg.agentSteps = []
                    
                    const newSteps = Array.isArray(event.data) ? event.data : [event.data]
                    newSteps.forEach(s => {
                        // Avoid duplicates and don't overwrite rich objects with simple strings if they represent the same status
                        if (!updatedMsg.agentSteps.some(existing => (typeof existing === 'string' ? existing === s : existing.title === s))) {
                            updatedMsg.agentSteps.push(s)
                        }
                    })
                    
                    // If it selected browser_automation, proactively mount the VNC player
                    if (updatedMsg.agentSteps.some(s => typeof s === 'string' ? s.includes('browser_automation') : false)) {
                       updatedMsg.isBrowserActive = true;
                       if (!activeVncConnections.value[currentMsgIndex]) {
                          initVnc(currentMsgIndex);
                       }
                    }
                    messages.value.splice(currentMsgIndex, 1, updatedMsg)
                } else if (event.type === 'thought-step') {
                    const updatedMsg = { ...messages.value[currentMsgIndex] }
                    if (!updatedMsg.agentSteps) updatedMsg.agentSteps = []
                    
                    // Add as a new step
                    updatedMsg.agentSteps.push(event.data)
                    updatedMsg.isThinkingExpanded = true // Auto-expand when new steps arrive
                    if (event.data.taskId) {
                      updatedMsg.taskId = event.data.taskId
                      activeTaskId.value = event.data.taskId
                    }
                    messages.value.splice(currentMsgIndex, 1, updatedMsg)
                } else if (event.type === 'skill') {
                    // Show the detected skill badge immediately
                    const updatedMsg = { ...messages.value[currentMsgIndex] }
                    updatedMsg.skillUsed = event.data.skillUsed
                    messages.value.splice(currentMsgIndex, 1, updatedMsg)
                } else if (event.type === 'output') {
                    const updatedMsg = { ...messages.value[currentMsgIndex] }
                    updatedMsg.streamOutput = (updatedMsg.streamOutput || '') + event.chunk
                    messages.value.splice(currentMsgIndex, 1, updatedMsg)
                    scrollTerminal()
                } else if (event.type === 'artifact') {
                    const updatedMsg = { ...messages.value[currentMsgIndex] }
                    if (!updatedMsg.artifacts) updatedMsg.artifacts = []
                    updatedMsg.artifacts.push(event.data)
                    if (event.data.taskId) {
                      updatedMsg.taskId = event.data.taskId
                      activeTaskId.value = event.data.taskId
                    }
                    messages.value.splice(currentMsgIndex, 1, updatedMsg)
                } else if (event.type === 'done') {
                const updatedMsg = { ...messages.value[currentMsgIndex] }
                updatedMsg.content = event.data.reply
                updatedMsg.skillUsed = event.data.skillUsed
                updatedMsg.agentSteps = event.data.agentSteps || []
                updatedMsg.isGenerating = false
                messages.value.splice(currentMsgIndex, 1, updatedMsg)
                activeTaskId.value = null
                activeMessageIndex.value = null
                
                if (event.data.conversationId && !currentConversationId.value) {
                    currentConversationId.value = event.data.conversationId
                    router.replace(`/chat/${event.data.conversationId}`)
                }
                emit('conversation-changed')
            } else if (event.type === 'error') {
                const updatedMsg = { ...messages.value[currentMsgIndex] }
                updatedMsg.content = `Error: ${event.data}`
                updatedMsg.isGenerating = false
                messages.value.splice(currentMsgIndex, 1, updatedMsg)
                activeTaskId.value = null
                activeMessageIndex.value = null
            }
          } catch (e) {
            console.warn('Failed to parse NDJSON:', part)
          }
        }
        scrollToBottom()
      }
    }

  } catch (err) {
    messages.value.push({ role: 'assistant', content: 'Failed to connect to the server.', isGenerating: false })
  } finally {
    loading.value = false
    if (!messages.value[activeMessageIndex.value]?.isGenerating) {
      activeTaskId.value = null
      activeMessageIndex.value = null
    }
    scrollToBottom()
  }
}
</script>

<style scoped>
.chat-view {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.chat-header {
  padding: 1rem 2rem;
  border-bottom: 1px solid var(--border-color);
  background: rgba(18, 18, 18, 0.8);
  backdrop-filter: blur(10px);
  position: sticky;
  top: 0;
  z-index: 10;
}
.header-main {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1rem;
}
.chat-header h1 {
  margin: 0 0 0.4rem 0;
  font-size: 1.6rem;
  font-weight: 700;
  color: #fff;
}
.chat-header p {
  margin: 0;
  color: #888;
  font-size: 0.95rem;
}

.agent-selector {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  background: rgba(255, 255, 255, 0.05);
  padding: 0.5rem 1rem;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.1);
}
.agent-selector label {
  color: #a0a0a0;
  font-size: 0.85rem;
  font-weight: 600;
}
.agent-selector select {
  background: transparent;
  color: #fff;
  border: none;
  font-size: 0.95rem;
  outline: none;
  cursor: pointer;
}
.agent-selector select:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.global-thinking {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  background: rgba(99, 102, 241, 0.1);
  padding: 0.5rem 1rem;
  border-radius: 20px;
  border: 1px solid rgba(99, 102, 241, 0.2);
  font-size: 0.8rem;
  color: #a5b4fc;
}
.thinking-dots {
  display: flex;
  gap: 3px;
}
.thinking-dots span {
  width: 4px;
  height: 4px;
  background: #a5b4fc;
  border-radius: 50%;
  animation: typing 1.4s infinite ease-in-out both;
}
.thinking-dots span:nth-child(2) { animation-delay: 0.2s; }
.thinking-dots span:nth-child(3) { animation-delay: 0.4s; }

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  gap: 1rem;
  color: #555;
  font-size: 0.95rem;
}

.messages {
  flex: 1;
  padding: 2rem;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
}
/* Thinking Process UI */
.thinking-process {
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 12px;
  margin-bottom: 1.5rem;
  overflow: hidden;
  backdrop-filter: blur(10px);
}

.thinking-header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px;
  cursor: pointer;
  user-select: none;
  font-weight: 500;
  color: #a0a0a0;
  transition: background 0.2s;
}
.thinking-header:hover {
  background: rgba(255, 255, 255, 0.02);
}

.pulse-icon {
  width: 8px;
  height: 8px;
  background: #6366f1;
  border-radius: 50%;
  box-shadow: 0 0 0 0 rgba(99, 102, 241, 0.7);
  animation: pulse 1.5s infinite;
}

@keyframes pulse {
  0% { transform: scale(0.95); box-shadow: 0 0 0 0 rgba(99, 102, 241, 0.7); }
  70% { transform: scale(1); box-shadow: 0 0 0 6px rgba(99, 102, 241, 0); }
  100% { transform: scale(0.95); box-shadow: 0 0 0 0 rgba(99, 102, 241, 0); }
}

.chevron {
  margin-left: auto;
  transition: transform 0.3s cubic-bezier(0.4, 0, 0.2, 1);
}
.chevron.open {
  transform: rotate(180deg);
}

.thinking-steps {
  padding: 8px 0 20px 0;
  border-top: 1px solid rgba(255, 255, 255, 0.05);
}

.thought-step {
  display: flex;
  padding: 0 20px;
  gap: 16px;
  position: relative;
}

.step-indicator {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 20px;
}

.step-dot {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(255, 255, 255, 0.1);
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  z-index: 1;
}

.thought-step.active .step-dot {
  background: #6366f1;
  border-color: #818cf8;
  box-shadow: 0 0 10px rgba(99, 102, 241, 0.3);
}

.step-line {
  position: absolute;
  top: 20px;
  bottom: -20px;
  width: 1px;
  background: rgba(255, 255, 255, 0.1);
}

.step-body {
  padding-bottom: 24px;
  flex: 1;
}

.step-title {
  font-size: 0.95rem;
  font-weight: 500;
  color: #e0e0e0;
  margin-bottom: 4px;
}

.step-description {
  font-size: 0.85rem;
  color: #888;
  line-height: 1.4;
}

.step-action {
  margin-top: 8px;
  padding: 6px 10px;
  background: rgba(0, 0, 0, 0.2);
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.05);
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.8rem;
  color: #6366f1;
}
.step-action code {
  color: #a5b4fc;
}

.message-wrapper {
  display: flex;
  width: 100%;
}
.message-wrapper.user {
  justify-content: flex-end;
}
.message-content {
  max-width: 75%;
  padding: 1rem 1.25rem;
  border-radius: 12px;
  line-height: 1.5;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  min-width: 0;
  overflow-wrap: anywhere;
}
.user .message-content {
  background-color: var(--accent-color);
  color: #fff;
  border-bottom-right-radius: 4px;
}
.assistant .message-content {
  background-color: var(--card-bg);
  border: 1px solid var(--border-color);
  border-bottom-left-radius: 4px;
}
.skill-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  background: rgba(99, 102, 241, 0.15);
  color: #a5b4fc;
  padding: 0.3rem 0.6rem;
  border-radius: 6px;
  font-size: 0.75rem;
  font-weight: 600;
  margin-bottom: 0.75rem;
  border: 1px solid rgba(99, 102, 241, 0.3);
}

.agent-steps {
  margin-bottom: 1rem;
  background: rgba(0,0,0,0.2);
  border-radius: 6px;
  padding: 0.5rem 1rem;
}
details summary {
  cursor: pointer;
  font-size: 0.85rem;
  color: #a0a0a0;
  font-weight: 500;
  user-select: none;
}
details summary:hover {
  color: #fff;
}
details ol {
  margin: 0.5rem 0 0 0;
  padding-left: 1.2rem;
  font-size: 0.8rem;
  color: #a0a0a0;
}
details li {
  margin-bottom: 0.25rem;
}
details code {
  background: rgba(255,255,255,0.05);
  padding: 2px 4px;
  border-radius: 4px;
  font-family: monospace;
}

.live-terminal {
  width: 100%;
  margin-bottom: 1rem;
  background: #0d1117;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid #30363d;
  box-shadow: 0 4px 12px rgba(0,0,0,0.5);
}
.terminal-header {
  background: #161b22;
  padding: 0.5rem 1rem;
  display: flex;
  align-items: center;
  border-bottom: 1px solid #30363d;
}
.terminal-header .dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  margin-right: 6px;
}
.terminal-header .red { background: #ff5f56; }
.terminal-header .yellow { background: #ffbd2e; }
.terminal-header .green { background: #27c93f; }
.terminal-header .title {
  color: #8b949e;
  font-size: 0.75rem;
  margin-left: 0.5rem;
  font-family: monospace;
  letter-spacing: 0.5px;
}
.terminal-body {
  padding: 1rem;
  max-height: 250px;
  overflow-y: auto;
}
.terminal-body pre {
  margin: 0;
  white-space: pre-wrap;
  word-wrap: break-word;
}
.terminal-body code {
  font-family: 'JetBrains Mono', 'Fira Code', Consolas, monospace;
  font-size: 0.8rem;
  color: #c9d1d9;
  line-height: 1.4;
}

.vnc-container {
  width: 100%;
  margin-bottom: 1rem;
  background: #000;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid #30363d;
  box-shadow: 0 4px 12px rgba(0,0,0,0.5);
  display: flex;
  flex-direction: column;
}
@keyframes pulse {
  0% { opacity: 0.5; }
  50% { opacity: 1; }
  100% { opacity: 0.5; }
}

.chat-inputRoot {
  padding: 1.25rem 2rem;
  border-top: 1px solid var(--border-color);
  background: rgba(18, 18, 18, 0.95);
}
.input-form {
  display: flex;
  gap: 0.75rem;
  max-width: 900px;
  margin: 0 auto;
}
.input-form input {
  flex: 1;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid var(--border-color);
  border-radius: 10px;
  padding: 0.85rem 1.15rem;
  color: #fff;
  font-size: 0.95rem;
  outline: none;
  font-family: inherit;
  transition: border-color 0.2s;
}
.input-form input:focus {
  border-color: var(--accent-color);
}
.input-form button {
  background: var(--accent-color);
  color: white;
  border: none;
  border-radius: 10px;
  padding: 0 1.25rem;
  font-weight: 600;
  font-size: 0.95rem;
  transition: background 0.2s;
  display: flex;
  align-items: center;
  justify-content: center;
}
.input-form button:hover:not(:disabled) {
  background: var(--accent-hover);
}
.input-form button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.attach-btn {
  background: rgba(255, 255, 255, 0.05) !important;
  color: #a0a0a0 !important;
  border: 1px solid var(--border-color) !important;
  padding: 0 0.8rem !important;
}
.attach-btn:hover {
  color: #fff !important;
  border-color: #555 !important;
}

.stop-btn {
  background: rgba(239, 68, 68, 0.16) !important;
  color: #fca5a5 !important;
  border: 1px solid rgba(239, 68, 68, 0.35) !important;
}
.stop-btn:hover {
  background: rgba(239, 68, 68, 0.28) !important;
  color: #fff !important;
}

.file-previews {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-bottom: 0.75rem;
  max-width: 900px;
  margin-left: auto;
  margin-right: auto;
}
.file-tag {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  background: rgba(99, 102, 241, 0.1);
  border: 1px solid rgba(99, 102, 241, 0.2);
  padding: 0.25rem 0.6rem;
  border-radius: 6px;
  font-size: 0.8rem;
  color: #a5b4fc;
}
.file-name {
  max-width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.remove-file {
  background: none;
  border: none;
  color: #666;
  cursor: pointer;
  font-size: 1.1rem;
  padding: 0;
  line-height: 1;
  margin-left: 0.2rem;
}
.remove-file:hover {
  color: #ff5f56;
}

.typing {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.typing span {
  display: inline-block;
  width: 6px;
  height: 6px;
  background-color: #a0a0a0;
  border-radius: 50%;
  animation: typing 1.4s infinite ease-in-out both;
}
.typing span:nth-child(1) { animation-delay: -0.32s; }
.typing span:nth-child(2) { animation-delay: -0.16s; }
.working-text {
  font-size: 0.85rem;
  color: #a0a0a0;
  margin-left: 0.5rem;
}

@keyframes typing {
  0%, 80%, 100% { transform: scale(0); }
  40% { transform: scale(1); }
}

/* Markdown Styles */
.text p { margin: 0; }

.markdown {
  line-height: 1.6;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.markdown > *:first-child {
  margin-top: 0;
}
.markdown > *:last-child {
  margin-bottom: 0;
}
.markdown p {
  margin: 0.5rem 0;
}
.markdown a {
  color: #a5b4fc;
  text-decoration: none;
}
.markdown a:hover {
  text-decoration: underline;
}
.markdown code {
  background: rgba(255, 255, 255, 0.1);
  padding: 0.15rem 0.3rem;
  border-radius: 4px;
  font-family: monospace;
  font-size: 0.85em;
  overflow-wrap: anywhere;
  word-break: break-all;
  white-space: pre-wrap;
}
.markdown pre {
  background: rgba(0, 0, 0, 0.3);
  padding: 1rem;
  border-radius: 8px;
  overflow-x: auto;
  margin: 1rem 0;
}
.markdown pre code {
  background: transparent;
  padding: 0;
  word-break: normal;
  white-space: pre;
}
.markdown ul, .markdown ol {
  padding-left: 1.5rem;
  margin: 0.5rem 0;
}
.markdown li {
  margin: 0.25rem 0;
}
.markdown h1, .markdown h2, .markdown h3, .markdown h4 {
  margin: 1.5rem 0 0.5rem 0;
  font-weight: 600;
}
.markdown h1:first-child, .markdown h2:first-child, .markdown h3:first-child {
  margin-top: 0;
}
/* Artifacts UI */
.artifacts-container {
  margin-top: 1rem;
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 12px;
  overflow: hidden;
}

.artifacts-title {
  padding: 8px 12px;
  background: rgba(255, 255, 255, 0.05);
  font-size: 0.8rem;
  font-weight: 600;
  text-transform: uppercase;
  color: #888;
  border-bottom: 1px solid rgba(255, 255, 255, 0.05);
}

.artifacts-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
  background: rgba(255, 255, 255, 0.05);
}

.artifact-item {
  background: rgba(15, 15, 20, 0.6);
  padding: 12px;
}

.artifact-preview {
  margin-bottom: 12px;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.1);
}
.artifact-preview img {
  display: block;
  max-width: 100%;
  height: auto;
  max-height: 400px;
  object-fit: contain;
}

.artifact-info {
  display: flex;
  align-items: center;
  gap: 10px;
}

.artifact-name {
  font-size: 0.9rem;
  color: #e0e0e0;
  flex: 1;
}

.artifact-download {
  font-size: 0.8rem;
  color: #6366f1;
  text-decoration: none;
  font-weight: 500;
  padding: 4px 8px;
  border-radius: 4px;
  background: rgba(99, 102, 241, 0.1);
  transition: all 0.2s;
}
.artifact-download:hover {
  background: rgba(99, 102, 241, 0.2);
  color: #818cf8;
}

.uploaded-files {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  margin-bottom: 0.5rem;
}

.uploaded-file-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.22rem 0.45rem;
  border-radius: 999px;
  font-size: 0.75rem;
  color: #c7d2fe;
  background: rgba(99, 102, 241, 0.14);
  border: 1px solid rgba(99, 102, 241, 0.25);
}

</style>
