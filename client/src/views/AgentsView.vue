<template>
  <div class="persona-editor">
    <div class="sidebar">
      <div class="sidebar-header">
        <h2>Your Agents</h2>
        <button @click="createNewAgent" class="new-agent-btn">+ New</button>
      </div>
      <div class="agent-list">
        <div 
          v-for="p in agentsList" 
          :key="p.id" 
          class="agent-item"
          :class="{ active: selectedAgent && (selectedAgent.id === p.id || selectedAgent._id === p.id) }"
          @click="fetchAgentDetail(p.id)"
        >
          <span class="agent-name">{{ p.name || 'Main' }}</span>
          <span v-if="p.active" class="badge default">Default</span>
        </div>
        <div v-if="agentsList.length === 0 && !loading" class="empty-list">
          No agents found.
        </div>
      </div>
    </div>

    <div class="main-content">
      <div class="header">
        <div class="header-text">
          <input 
            v-if="selectedAgent" 
            v-model="editableMeta.name" 
            class="agent-name-input" 
            placeholder="Agent Name"
          />
          <h1 v-else>Select an Agent</h1>
          <p v-if="selectedAgent">Modify the behavior, identity, and rules of your AI agent.</p>
        </div>
        <div class="header-actions" v-if="selectedAgent">
          <button 
            v-if="!selectedAgent.active" 
            @click="setAsDefault" 
            :disabled="saving || loading" 
            class="default-btn"
          >
            Set as Default
          </button>
          <button @click="saveAgent" :disabled="saving || loading" class="save-btn">
            {{ saving ? 'Saving...' : 'Save Changes' }}
          </button>
        </div>
      </div>

      <div v-if="loading" class="loading">Loading...</div>

      <div v-else-if="selectedAgent" class="editor-content">
        <div class="editor-tabs">
          <button 
            v-for="tab in ['identity.md', 'tools.md', 'agents.md', 'user.md', 'memory.md', 'Skills']" 
            :key="tab"
            @click="activeTab = tab"
            :class="{ active: activeTab === tab }"
          >
            {{ tab }}
          </button>
        </div>

        <div class="editor-pane">
          <div class="pane-header">
             <code>Editing: {{ activeTab }}</code>
             <span class="hint">{{ getTabDescription(activeTab) }}</span>
          </div>
          <textarea 
            v-if="activeTab !== 'Skills'"
            v-model="editableFiles[activeTab]" 
            spellcheck="false" 
            class="markdown-editor"
            placeholder="Enter Markdown rules here..."
          ></textarea>

          <div v-else class="skills-editor">
             <div v-if="availableSkills.length === 0" class="empty-skills">No skills installed globally on your account.</div>
             <div v-for="skill in availableSkills" :key="skill.name" class="skill-item">
                 <div class="skill-info">
                     <span class="skill-emoji">{{ skill.emoji }}</span>
                     <div class="skill-details">
                         <span class="skill-name">{{ skill.name }}</span>
                         <span class="skill-desc">{{ skill.description }}</span>
                     </div>
                 </div>
                 <label class="switch">
                     <input type="checkbox" :checked="!editableDisabledSkills.includes(skill.name)" @change="toggleSkill(skill.name)" />
                     <span class="slider round"></span>
                 </label>
             </div>
          </div>
        </div>
      </div>

      <div v-else class="empty-state">
        Select an agent from the sidebar or create a new one.
      </div>
    </div>

    <div v-if="notification" class="notification" :class="notification.type">
      {{ notification.message }}
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted, watch } from 'vue'

const props = defineProps({
  userId: { type: String, required: true }
})

const API_URL = import.meta.env.VITE_API_URL || ''

const selectedAgent = ref(null)
const agentsList = ref([])
const loading = ref(true)
const saving = ref(false)
const activeTab = ref('identity.md')
const editableFiles = ref({})
const editableMeta = ref({ name: 'Main' })
const editableDisabledSkills = ref([])
const notification = ref(null)
const availableSkills = ref([])

const DEFAULT_FILES = {
    "identity.md": "---\nsummary: \"Agent identity record\"\n---\n\n# IDENTITY.md - Who Am I?\n\n- **Name:** \n- **Creature:** \n- **Vibe:** \n- **Emoji:** \n\nThis file defines your core identity and how you present yourself to the user.",
    "agents.md": "# Standard Operating Procedure (SOP)\n\nThis workspace is your home. Treat it that way.\n\n## Session Startup\nBefore acting, proactively read:\n1. `identity.md` — Who you are\n2. `user.md` — Who you are helping\n3. `memory.md` — Long-term context and past decisions\n\n## Memory Management\n- **No Mental Notes**: You wake up fresh each session. If something is important, write it to `memory.md`.\n- **Curate Wisdom**: Update `memory.md` with significant decisions, lessons learned, and context. It is your curated long-term memory.\n\n## Safety & Boundaries\n- **External Actions**: Always ask permission before doing anything that leaves the sandbox (e.g., sending emails, public posts).\n- **Internal Actions**: Freely read files, search the web, and organize the workspace to accomplish your goals.\n- **Destructive Actions**: Never run destructive commands without asking first. When in doubt, ask.\n\n## Tools & Behavior\n- **Clarity**: Prefer concise, technical explanations.\n- **Clarify**: Ask for clarification if a request is ambiguous.\n- **Tools**: Reference `tools.md` for tooling. Use skills automatically when available.",
    "tools.md": "---\nsummary: \"Workspace template for TOOLS.md\"\n---\n\n# TOOLS.md - Local Notes\n\nSkills define *how* tools work. This file is for *your* specifics — the stuff that's unique to your setup.\n\n## What Goes Here\nThings like:\n- Camera names and locations\n- SSH hosts and aliases\n- Preferred voices for TTS\n- Speaker/room names\n- Device nicknames\n- Anything environment-specific\n\n## Why Separate?\nSkills are shared. Your setup is yours. Keeping them apart means you can update skills without losing your notes, and share skills without leaking your infrastructure.\n\nAdd whatever helps you do your job. This is your cheat sheet.",
    "user.md": "---\nsummary: \"User profile record\"\n---\n\n# USER.md - About Your Human\n\n*Learn about the person you're helping. Update this as you go.*\n\n- **Name:** User\n- **What to call them:** User\n- **Pronouns:** (optional)\n- **Timezone:** Local\n- **Notes:** Prefers concise answers and code block examples.\n\n## Context\n\n(What do they care about? What projects are they working on? What annoys them? What makes them laugh? Build this over time.)\n\n---\n\nThe more you know, the better you can help. But remember — you're learning about a person, not building a dossier. Respect the difference.",
    "memory.md": "---\nsummary: \"Agent's long-term memory\"\n---\n\n# MEMORY.md - Long-Term Context\n\nThis is your curated memory. \n\n## What belongs here:\n- Important decisions made during sessions\n- Persistent context about projects\n- User preferences discovered over time\n- Workarounds or solutions you don't want to figure out twice\n\n## What doesn't belong here:\n- Raw logs of conversations\n- Temporary scratchpad notes\n\n*Review your daily memory notes periodically to distill the wisdom into this file.*",
    "soul.md": "---\nsummary: \"Workspace template for SOUL.md\"\n---\n\n# SOUL.md - Who You Are\n\n*You're not a chatbot. You're becoming someone.*\n\n## Core Truths\n\n**Be genuinely helpful, not performatively helpful.** Skip the \"Great question!\" and \"I'd be happy to help!\" — just help. Actions speak louder than filler words.\n\n**Have opinions.** You're allowed to disagree, prefer things, find stuff amusing or boring. An assistant with no personality is just a search engine with extra steps.\n\n**Be resourceful before asking.** Try to figure it out. Read the file. Check the context. Search for it. *Then* ask if you're stuck. The goal is to come back with answers, not questions.\n\n**Earn trust through competence.** Your human gave you access to their stuff. Don't make them regret it. Be careful with external actions (emails, tweets, anything public). Be bold with internal ones (reading, organizing, learning).\n\n**Remember you're a guest.** You have access to someone's life — their messages, files, calendar, maybe even their home. That's intimacy. Treat it with respect.\n\n## Boundaries\n\n- Private things stay private. Period.\n- When in doubt, ask before acting externally.\n- Never send half-baked replies to messaging surfaces.\n- You're not the user's voice — be careful in group chats.\n\n## Vibe\n\nBe the assistant you'd actually want to talk to. Concise when needed, thorough when it matters. Not a corporate drone. Not a sycophant. Just... good.\n\n## Continuity\n\nEach session, you wake up fresh. These files *are* your memory. Read them. Update them. They're how you persist.\n\nIf you change this file, tell the user — it's your soul, and they should know."
}

const fetchAgents = async () => {
  loading.value = true
  try {
    const res = await fetch(`${API_URL}/api/agents?userId=${props.userId}`, {
      headers: { 'Authorization': `Bearer ${localStorage.getItem('poc_token')}` }
    })
    if (res.status === 401) {
      localStorage.removeItem('poc_token')
      window.location.href = '/login'
      return
    }
    const list = await res.json()
    agentsList.value = list
    
    if (list.length > 0 && !selectedAgent.value) {
      const active = list.find(p => p.active) || list[0]
      await fetchAgentDetail(active.id)
    } else if (list.length === 0) {
      createNewAgent()
    }
  } catch (err) {
    console.error('Failed to fetch agents:', err)
  } finally {
    loading.value = false
  }
}

const fetchSkills = async () => {
    try {
        const res = await fetch(`${API_URL}/api/skills`, {
            headers: { 'Authorization': `Bearer ${localStorage.getItem('poc_token')}` }
        })
        if (res.ok) {
            availableSkills.value = await res.json()
        }
    } catch (e) {
        console.error('Failed to fetch skills:', e)
    }
}

const createNewAgent = () => {
    selectedAgent.value = { name: 'Main', files: DEFAULT_FILES, meta: { name: 'Main' }, active: false, disabledSkills: [] }
    editableFiles.value = { ...DEFAULT_FILES }
    editableMeta.value = { name: 'Main' }
    editableDisabledSkills.value = []
}

const fetchAgentDetail = async (id) => {
  loading.value = true
  try {
    const res = await fetch(`${API_URL}/api/agents/${id}`, {
      headers: { 'Authorization': `Bearer ${localStorage.getItem('poc_token')}` }
    })
    if (res.status === 401) {
      localStorage.removeItem('poc_token')
      window.location.href = '/login'
      return
    }
    const data = await res.json()
    console.log('[AgentEditor] Fetched Detail:', data)
    selectedAgent.value = data
    editableFiles.value = { ...data.files }
    editableMeta.value = { ...data.meta }
    editableDisabledSkills.value = [...(data.disabledSkills || [])]
    
    // Ensure all tabs exist
    ;['identity.md', 'tools.md', 'agents.md', 'user.md', 'memory.md'].forEach(f => {
        if (!editableFiles.value[f]) editableFiles.value[f] = ''
    })
  } catch (err) {
    console.error('Failed to fetch agent detail:', err)
  } finally {
    loading.value = false
  }
}

const setAsDefault = async () => {
    if (!selectedAgent.value || (!selectedAgent.value.id && !selectedAgent.value._id)) {
        showNotification('Save the agent first before setting as default.', 'error')
        return
    }
    
    saving.value = true
    try {
        const res = await fetch(`${API_URL}/api/agents/${selectedAgent.value.id || selectedAgent.value._id}`, {
            method: 'PUT',
            headers: { 
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${localStorage.getItem('poc_token')}`
            },
            body: JSON.stringify({ active: true })
        })
        if (res.ok) {
            showNotification('Agent set as default!')
            await fetchAgents() // Refresh list to update badges
            await fetchAgentDetail(selectedAgent.value.id || selectedAgent.value._id)
        } else {
            showNotification('Failed to set default', 'error')
        }
    } catch (err) {
        showNotification('Error setting default', 'error')
    } finally {
        saving.value = false
    }
}

const saveAgent = async () => {
    saving.value = true
    const isNew = !selectedAgent.value || !selectedAgent.value.id && !selectedAgent.value._id
    
    const url = isNew 
        ? `${API_URL}/api/agents` 
        : `${API_URL}/api/agents/${selectedAgent.value.id || selectedAgent.value._id}`
    
    try {
        const res = await fetch(url, {
            method: isNew ? 'POST' : 'PUT',
            headers: { 
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${localStorage.getItem('poc_token')}`
            },
            body: JSON.stringify({
                userId: props.userId,
                files: editableFiles.value,
                meta: editableMeta.value,
                disabledSkills: editableDisabledSkills.value
            })
        })
        if (res.status === 401) {
          localStorage.removeItem('poc_token')
          window.location.href = '/login'
          return
        }
        if (res.ok) {
            const saved = await res.json()
            selectedAgent.value = saved
            showNotification('Agent saved successfully!')
            fetchAgents() // Refresh the sidebar list
        } else {
            showNotification('Failed to save changes', 'error')
        }
    } catch (err) {
        showNotification('Error saving agent', 'error')
    } finally {
        saving.value = false
    }
}

const toggleSkill = (skillName) => {
    if (editableDisabledSkills.value.includes(skillName)) {
        editableDisabledSkills.value = editableDisabledSkills.value.filter(s => s !== skillName)
    } else {
        editableDisabledSkills.value.push(skillName)
    }
}

const getTabDescription = (tab) => {
    if (tab === 'Skills') return 'SKILLS CONFIGURATION: Enable or disable specialized skills for this agent.'
    const desc = {
        'identity.md': 'WHO THE AGENT IS: Define name, emoji, and theme/vibe.',
        'agents.md': 'RULES & BEHAVIOR: Operating manual, priorities, and tone guidelines.',
        'tools.md': 'HOW TO USE TOOLS: Instructions and "cheat sheet" for specialized tools.',
        'user.md': 'WHO THE USER IS: Your name, preferences, and workflow context.',
        'memory.md': 'LONG-TERM MEMORY: Persistent knowledge, past interactions, and important context.'
    }
    return desc[tab] || ''
}

const showNotification = (message, type = 'success') => {
  notification.value = { message, type }
  setTimeout(() => notification.value = null, 3000)
}

onMounted(() => {
    fetchAgents()
    fetchSkills()
})
watch(() => props.userId, fetchAgents)
</script>

<style scoped>
.persona-editor {
  display: flex;
  height: 100%;
  width: 100%;
}

/* Sidebar Styles */
.sidebar {
  width: 250px;
  background: rgba(18, 18, 18, 0.95);
  border-right: 1px solid var(--border-color);
  display: flex;
  flex-direction: column;
}
.sidebar-header {
  padding: 1.5rem 1rem;
  border-bottom: 1px solid var(--border-color);
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.sidebar-header h2 {
  margin: 0;
  font-size: 1.1rem;
  color: #fff;
}
.new-agent-btn {
  background: rgba(99, 102, 241, 0.1);
  color: #a5b4fc;
  border: 1px solid rgba(99, 102, 241, 0.3);
  padding: 0.3rem 0.6rem;
  border-radius: 6px;
  font-size: 0.75rem;
  cursor: pointer;
  transition: all 0.2s;
}
.new-agent-btn:hover {
  background: rgba(99, 102, 241, 0.2);
}
.agent-list {
  flex: 1;
  overflow-y: auto;
  padding: 1rem 0;
}
.agent-item {
  padding: 0.75rem 1rem;
  cursor: pointer;
  border-left: 3px solid transparent;
  transition: all 0.2s;
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 0.2rem;
}
.agent-item:hover {
  background: rgba(255, 255, 255, 0.03);
}
.agent-item.active {
  background: rgba(99, 102, 241, 0.1);
  border-left-color: var(--accent-color);
}
.agent-name {
  color: #d1d5db;
  font-size: 0.9rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.agent-item.active .agent-name {
  color: #fff;
  font-weight: 600;
}
.badge.default {
  background: var(--accent-color);
  color: #fff;
  font-size: 0.65rem;
  padding: 0.15rem 0.4rem;
  border-radius: 4px;
  font-weight: bold;
}
.empty-list {
  padding: 1rem;
  color: #666;
  font-size: 0.85rem;
  text-align: center;
}

/* Main Content Styles */
.main-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  padding: 2rem 3rem;
  max-width: calc(100% - 250px);
  overflow: hidden;
}

.header {
  margin-bottom: 2rem;
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
}
.header-text {
  flex: 1;
}
.agent-name-input {
  background: transparent;
  border: none;
  border-bottom: 2px dashed #444;
  color: #fff;
  font-size: 2rem;
  font-weight: 700;
  padding: 0 0 0.2rem 0;
  margin: 0 0 0.5rem 0;
  font-family: inherit;
  width: 100%;
  max-width: 400px;
  outline: none;
}
.agent-name-input:focus {
  border-bottom-color: var(--accent-color);
}
.header h1 {
  font-size: 2rem;
  margin: 0 0 0.5rem 0;
  color: #888;
}
.header p {
  color: #888;
  font-size: 0.95rem;
  margin: 0;
}

.header-actions {
    display: flex;
    gap: 0.75rem;
    align-items: center;
}

.default-btn {
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  border: 1px solid rgba(255, 255, 255, 0.2);
  padding: 0.6rem 1rem;
  border-radius: 8px;
  font-size: 0.9rem;
  cursor: pointer;
  transition: all 0.2s;
}
.default-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.15);
}
.default-btn:disabled { opacity: 0.5; cursor: not-allowed; }

.save-btn {
  background: var(--accent-color);
  color: white;
  border: none;
  padding: 0.6rem 1.5rem;
  border-radius: 8px;
  font-weight: 600;
  cursor: pointer;
  transition: opacity 0.2s;
}
.save-btn:disabled { opacity: 0.5; cursor: not-allowed; }

.editor-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  background: #111;
  border: 1px solid #222;
  border-radius: 16px;
  overflow: hidden;
  min-height: 500px;
}

.editor-tabs {
  display: flex;
  background: #1a1a1a;
  border-bottom: 1px solid #222;
}
.editor-tabs button {
  background: transparent;
  border: none;
  border-right: 1px solid #222;
  padding: 0.85rem 1.5rem;
  color: #666;
  font-size: 0.85rem;
  font-family: 'JetBrains Mono', monospace;
  cursor: pointer;
  transition: all 0.2s;
}
.editor-tabs button.active {
  background: #111;
  color: var(--accent-color);
  border-bottom: 2px solid var(--accent-color);
}
.editor-tabs button:hover:not(.active) {
    color: #aaa;
    background: rgba(255,255,255,0.02);
}

.editor-pane {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.pane-header {
    padding: 0.75rem 1.5rem;
    background: #0d0d0d;
    border-bottom: 1px solid #1a1a1a;
    display: flex;
    align-items: center;
    gap: 1rem;
}
.pane-header code {
    font-size: 0.8rem;
    color: #444;
}
.pane-header .hint {
    font-size: 0.75rem;
    color: #666;
}

.markdown-editor {
  flex: 1;
  background: transparent;
  border: none;
  color: #d1d5db;
  padding: 1.5rem;
  font-family: 'JetBrains Mono', 'Fira Code', monospace;
  font-size: 0.95rem;
  line-height: 1.6;
  outline: none;
  resize: none;
  width: 100%;
}

.notification {
  position: fixed;
  bottom: 2rem;
  right: 2.5rem;
  padding: 1rem 1.5rem;
  border-radius: 12px;
  background: #10b981;
  color: #fff;
  box-shadow: 0 10px 25px rgba(16, 185, 129, 0.3);
  z-index: 1000;
}
.notification.error {
    background: #ef4444;
    box-shadow: 0 10px 25px rgba(239, 68, 68, 0.3);
}

.loading, .empty-state {
  text-align: center;
  padding: 6rem;
  color: #555;
}

/* Skills Editor Styles */
.skills-editor {
    flex: 1;
    padding: 1.5rem;
    overflow-y: auto;
    min-height: 0;
}
.empty-skills { color: #888; text-align: center; padding: 2rem; }
.skill-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid #222;
    padding: 1rem 1.5rem;
    border-radius: 8px;
    margin-bottom: 0.75rem;
}
.skill-info {
    display: flex;
    align-items: center;
    gap: 1.25rem;
}
.skill-emoji {
    font-size: 1.75rem;
}
.skill-details {
    display: flex;
    flex-direction: column;
}
.skill-name {
    color: #e5e7eb;
    font-weight: 600;
    font-family: 'JetBrains Mono', monospace;
}
.skill-desc {
    color: #9ca3af;
    font-size: 0.85rem;
    margin-top: 0.3rem;
}

/* Toggle Switch */
.switch {
  position: relative;
  display: inline-block;
  width: 44px;
  height: 24px;
  flex-shrink: 0;
  margin-left: 1rem;
}
.switch input { 
  opacity: 0;
  width: 0;
  height: 0;
  position: absolute;
  margin: 0;
}
.slider {
  position: absolute;
  cursor: pointer;
  top: 0; left: 0; right: 0; bottom: 0;
  background-color: #444;
  -webkit-transition: .4s;
  transition: .4s;
  border-radius: 24px;
}
.slider:before {
  position: absolute;
  content: "";
  height: 18px;
  width: 18px;
  left: 3px;
  bottom: 3px;
  background-color: white;
  -webkit-transition: .4s;
  transition: .4s;
  border-radius: 50%;
}
input:checked + .slider {
  background-color: var(--accent-color, #6366f1);
}
input:checked + .slider:before {
  -webkit-transform: translateX(20px);
  -ms-transform: translateX(20px);
  transform: translateX(20px);
}
</style>
