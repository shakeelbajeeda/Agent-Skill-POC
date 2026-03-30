<template>
  <div class="app-layout">
    <nav v-if="!isAuthPage && !isFullscreenPage" class="sidebar">
      <div class="sidebar-header">
        <h2>Agent Skills</h2>
        <button v-if="user" class="new-chat-btn" @click="startNewChat" title="New Chat">
          <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none">
            <path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
          </svg>
        </button>
      </div>

      <div class="nav-links">
        <router-link to="/" class="nav-item" exact>
          <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
          Chat
        </router-link>
        <router-link to="/skills" class="nav-item">
          <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none"><path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"></path></svg>
          Installed Skills
        </router-link>
        <router-link to="/agents" class="nav-item">
          <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
          Agents
        </router-link>
        <router-link to="/shell" class="nav-item">
          <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>
          Terminal
        </router-link>
        <router-link to="/desktop" class="nav-item">
          <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none">
            <rect x="2" y="3" width="20" height="14" rx="2" ry="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>
          </svg>
          Machine UI
        </router-link>

        <router-link to="/settings" class="nav-item">
          <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>
          Settings
        </router-link>
      </div>

      <div class="conversations-section">
        <div class="section-header">
          <div class="section-label">Recent Conversations</div>
          <button
            v-if="conversations.length > 0"
            class="clear-all-btn"
            title="Delete all conversations"
            @click="clearAllConversations"
          >
            Clear All
          </button>
        </div>
        <div class="conversation-list">
          <div v-if="loadingConversations" class="conv-loading">Loading...</div>
          <div v-else-if="conversations.length === 0" class="conv-empty">No conversations yet</div>
          <div
            v-for="conv in conversations"
            :key="conv._id"
            class="conv-item"
            :class="{ active: conv._id === activeId }"
            @click="openConversation(conv._id)"
          >
            <div class="conv-main">
              <div class="conv-title">{{ conv.title }}</div>
              <div class="conv-date">{{ formatDate(conv.updatedAt) }}</div>
            </div>
            <button
              class="conv-delete-btn"
              title="Delete conversation"
              @click.stop="deleteConversation(conv._id)"
            >
              ×
            </button>
          </div>
        </div>
      </div>

      <div class="sidebar-footer">
        <div class="machine-status" :class="machineState">
          <span class="status-dot"></span>
          <span class="status-label">Machine: {{ machineState }}</span>
        </div>
        <div v-if="user" class="user-profile">
          <div class="user-info">
            <div class="user-avatar">{{ user.name.charAt(0).toUpperCase() }}</div>
            <span class="user-name">{{ user.name }}</span>
          </div>
          <button @click="logout" class="logout-btn" title="Logout">
            <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
          </button>
        </div>
      </div>
    </nav>
    <main class="content">
      <router-view 
        :userId="activeUser" 
        :machineId="appMachineId"
        @conversation-changed="fetchConversations"
      ></router-view>
    </main>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'

const router = useRouter()
const route = useRoute()

const conversations = ref([])
const loadingConversations = ref(false)
const token = ref(localStorage.getItem('poc_token'))
const user = ref(JSON.parse(localStorage.getItem('poc_user') || 'null'))
const activeUser = ref(localStorage.getItem('poc_activeUser'))
const machineState = ref('stopped') // stopped, booting, running
const appMachineId = ref(null)

const activeId = computed(() => route.params.conversationId || null)
const isAuthPage = computed(() => ['login', 'register'].includes(route.name))
const isFullscreenPage = computed(() => ['shell', 'desktop'].includes(route.name))

const API_URL = import.meta.env.VITE_API_URL || ''

const logout = () => {
  localStorage.removeItem('poc_token')
  localStorage.removeItem('poc_user')
  localStorage.removeItem('poc_activeUser')
  window.location.href = '/login'
}

const fetchConversations = async () => {
  if (!token.value) return
  loadingConversations.value = true
  try {
    const res = await fetch(`${API_URL}/api/conversations?userId=${activeUser.value}`, {
      headers: { 'Authorization': `Bearer ${token.value}` }
    })
    if (res.status === 401) return logout()
    conversations.value = await res.json()
  } catch (err) {
    console.error('Failed to fetch conversations:', err)
  } finally {
    loadingConversations.value = false
  }
}

const fetchMachineStatus = async () => {
  if (!token.value) return
  try {
    const res = await fetch(`${API_URL}/api/machine/status?userId=${activeUser.value}`, {
      headers: { 'Authorization': `Bearer ${token.value}` }
    })
    if (res.status === 401) return logout()
    const data = await res.json()
    machineState.value = data.state || 'stopped'
    appMachineId.value = data.machineId || null
  } catch (err) {
    console.error('Failed to fetch machine status:', err)
  }
}

const openConversation = (id) => {
  router.push(`/chat/${id}`)
}

const startNewChat = () => {
  router.push('/')
}

const deleteConversation = async (id) => {
  const ok = window.confirm('Delete this conversation? This cannot be undone.')
  if (!ok) return

  try {
    const res = await fetch(`${API_URL}/api/conversations/${id}?userId=${activeUser.value}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${token.value}` }
    })
    if (res.status === 401) return logout()
    if (!res.ok) throw new Error('Failed to delete conversation')

    conversations.value = conversations.value.filter(c => c._id !== id)
    if (activeId.value === id) {
      router.push('/')
    }
  } catch (err) {
    console.error('Failed to delete conversation:', err)
  }
}

const clearAllConversations = async () => {
  const ok = window.confirm('Delete all conversations? This cannot be undone.')
  if (!ok) return

  try {
    const res = await fetch(`${API_URL}/api/conversations?userId=${activeUser.value}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${token.value}` }
    })
    if (res.status === 401) return logout()
    if (!res.ok) throw new Error('Failed to clear conversations')

    conversations.value = []
    if (activeId.value) router.push('/')
  } catch (err) {
    console.error('Failed to clear conversations:', err)
  }
}

const formatDate = (dateStr) => {
  const d = new Date(dateStr)
  const now = new Date()
  const diff = now - d
  if (diff < 60000) return 'Just now'
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`
  return d.toLocaleDateString()
}

onMounted(() => {
  fetchConversations()
  fetchMachineStatus()
  // Poll machine status every 10 seconds
  setInterval(fetchMachineStatus, 10000)
})
</script>

<style scoped>
.app-layout {
  display: flex;
  height: 100vh;
}
.sidebar {
  width: 280px;
  background-color: #1a1a1a;
  border-right: 1px solid var(--border-color);
  padding: 1.25rem;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.sidebar-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 1.25rem;
}
.sidebar-header h2 {
  margin: 0;
  font-size: 1.2rem;
  background: linear-gradient(135deg, var(--accent-color), #a78bfa);
  background-clip: text;
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
}
.user-profile {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.75rem;
  background: rgba(255, 255, 255, 0.05);
  border-radius: 12px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  transition: all 0.2s;
}
.user-profile:hover {
  background: rgba(255, 255, 255, 0.08);
}
.user-info {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  overflow: hidden;
}
.user-avatar {
  width: 32px;
  height: 32px;
  background: var(--accent-color);
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: bold;
  font-size: 0.9rem;
  color: white;
  flex-shrink: 0;
}
.user-name {
  font-size: 0.9rem;
  font-weight: 600;
  color: #fff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.logout-btn {
  background: none;
  border: none;
  color: #666;
  cursor: pointer;
  padding: 4px;
  display: flex;
  align-items: center;
  transition: all 0.2s;
  border-radius: 6px;
}
.logout-btn:hover {
  color: #ef4444;
  background: rgba(239, 68, 68, 0.1);
}
.sidebar-footer {
  margin-top: auto;
  padding-top: 1rem;
  border-top: 1px solid var(--border-color);
  display: flex;
  flex-direction: column;
  gap: 1rem;
}
.machine-status {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.5rem 0.75rem;
  background: rgba(0,0,0,0.2);
  border-radius: 10px;
  width: 100%;
}
.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #666;
}
.stopped .status-dot { background: #ef4444; }
.booting .status-dot { background: #ffbd2e; animation: pulse 1s infinite alternate; }
.running .status-dot { background: #10b981; box-shadow: 0 0 10px rgba(16, 185, 129, 0.4); }
.status-label {
  font-size: 0.8rem;
  color: #94a3b8;
  font-weight: 500;
}
@keyframes pulse {
  from { opacity: 0.4; transform: scale(0.95); }
  to { opacity: 1; transform: scale(1.05); }
}
.new-chat-btn {
  background: rgba(99, 102, 241, 0.15);
  border: 1px solid rgba(99, 102, 241, 0.3);
  border-radius: 8px;
  padding: 0.5rem;
  color: #a5b4fc;
  cursor: pointer;
  transition: all 0.2s;
  display: flex;
  align-items: center;
  justify-content: center;
}
.new-chat-btn:hover {
  background: rgba(99, 102, 241, 0.3);
  color: #fff;
}
.nav-links {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  margin-bottom: 1.25rem;
}
.nav-item {
  padding: 0.6rem 0.85rem;
  border-radius: 8px;
  color: var(--text-color);
  transition: all 0.2s;
  font-weight: 500;
  font-size: 0.9rem;
  display: flex;
  align-items: center;
  gap: 0.6rem;
}
.nav-item:hover {
  background-color: rgba(255, 255, 255, 0.05);
}
.nav-item.router-link-active {
  background-color: var(--accent-color);
  color: white;
}
.conversations-section {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-top: 1px solid var(--border-color);
  padding-top: 1rem;
}
.section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 0.6rem;
}
.section-label {
  font-size: 0.7rem;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: #666;
  font-weight: 600;
  padding: 0 0.25rem;
}
.clear-all-btn {
  border: 1px solid rgba(239, 68, 68, 0.25);
  background: rgba(239, 68, 68, 0.08);
  color: #fca5a5;
  border-radius: 8px;
  padding: 0.2rem 0.5rem;
  font-size: 0.7rem;
  cursor: pointer;
}
.clear-all-btn:hover {
  background: rgba(239, 68, 68, 0.18);
  color: #fee2e2;
}
.conversation-list {
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}
.conv-item {
  padding: 0.6rem 0.75rem;
  border-radius: 8px;
  cursor: pointer;
  transition: all 0.15s;
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.conv-item:hover {
  background: rgba(255, 255, 255, 0.05);
}
.conv-main {
  min-width: 0;
  flex: 1;
}
.conv-item.active {
  background: rgba(99, 102, 241, 0.15);
  border: 1px solid rgba(99, 102, 241, 0.25);
}
.conv-title {
  font-size: 0.85rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: #e0e0e0;
}
.conv-date {
  font-size: 0.7rem;
  color: #666;
  margin-top: 0.15rem;
}
.conv-delete-btn {
  border: none;
  background: transparent;
  color: #777;
  cursor: pointer;
  width: 20px;
  height: 20px;
  border-radius: 6px;
  line-height: 1;
  font-size: 15px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.conv-delete-btn:hover {
  color: #fff;
  background: rgba(239, 68, 68, 0.3);
}
.conv-loading,
.conv-empty {
  font-size: 0.8rem;
  color: #555;
  text-align: center;
  padding: 1rem 0;
}
.content {
  flex: 1;
  overflow-y: auto;
  position: relative;
}
</style>
