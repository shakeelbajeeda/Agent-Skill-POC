<template>
  <div class="skills-view">
    <div class="header">
      <div class="header-text">
        <h1>Installed Skills</h1>
        <p>These components are dynamically provisioned to your Fly.io sandbox from the Brain's repository.</p>
      </div>
      <button @click="showInstallModal = true" class="install-btn">
        <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
        Install Skill
      </button>
    </div>
    
    <div v-if="loading" class="loading">Loading skills...</div>
    
    <div v-else class="skills-grid">
      <div v-for="skill in skills" :key="skill.name" class="skill-card" :class="{ 'skill-disabled': !skill.enabled }">
        <div class="skill-top">
          <div class="skill-icon">
            <span class="emoji">{{ skill.emoji || '🛠️' }}</span>
          </div>
          <div class="skill-actions">
            <label class="switch" title="Enable/Disable Skill">
              <input type="checkbox" :checked="skill.enabled" @change="toggleSkill(skill)">
              <span class="slider round"></span>
            </label>
            <button class="remove-btn" @click="removeSkill(skill)" title="Remove Skill">
              <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>
            </button>
          </div>
        </div>
        <div class="skill-info">
          <h3>{{ skill.name }} <span v-if="!skill.enabled" class="disabled-badge">Disabled</span></h3>
          <p>{{ skill.description }}</p>
          <div class="skill-meta">Source: {{ skill.source || 'Built-in' }}</div>
        </div>
      </div>
      
      <div v-if="skills.length === 0" class="empty-state">
        No skills discovered. Try installing one from GitHub!
      </div>
    </div>

    <!-- Install Modal -->
    <div v-if="showInstallModal" class="modal-overlay" @click.self="showInstallModal = false">
      <div class="modal">
        <h2>Install New Skill</h2>
        <p>Enter a GitHub repository or a direct URL to a skill tarball.</p>
        
        <div class="form-group">
          <label>Source URI</label>
          <input 
            v-model="installSource" 
            placeholder="github:owner/repo or https://..." 
            class="modal-input"
          />
          <span class="hint">Example: <code>github:botsify/skill-web-search</code></span>
        </div>

        <div class="modal-actions">
          <button @click="showInstallModal = false" class="cancel-btn">Cancel</button>
          <button @click="installSkill" :disabled="!installSource || installing" class="confirm-btn">
            {{ installing ? 'Installing...' : 'Install Skill' }}
          </button>
        </div>
      </div>
    </div>
    
    <!-- Remove Confirmation Modal -->
    <div v-if="showRemoveModal" class="modal-overlay" @click.self="cancelRemove">
      <div class="modal">
        <h2>Remove Skill</h2>
        <p>Are you sure you want to remove <strong>{{ skillToRemove?.name }}</strong>? This action cannot be undone.</p>
        
        <div class="modal-actions">
          <button @click="cancelRemove" class="cancel-btn">Cancel</button>
          <button @click="confirmRemove" class="danger-btn">
            Remove Skill
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted, watch } from 'vue'

const props = defineProps({
  userId: { type: String, required: true }
})

const API_URL = import.meta.env.VITE_API_URL || ''

const skills = ref([])
const loading = ref(true)
const showInstallModal = ref(false)
const installSource = ref('')
const installing = ref(false)

const showRemoveModal = ref(false)
const skillToRemove = ref(null)

const fetchSkills = async () => {
  loading.value = true
  try {
    const res = await fetch(`${API_URL}/api/skills?userId=${props.userId}`, {
      headers: { 'Authorization': `Bearer ${localStorage.getItem('poc_token')}` }
    })
    if (res.status === 401) {
      localStorage.removeItem('poc_token')
      window.location.href = '/login'
      return
    }
    skills.value = await res.json()
  } catch (err) {
    console.error('Failed to fetch skills:', err)
  } finally {
    loading.value = false
  }
}

const installSkill = async () => {
  if (!installSource.value) return
  installing.value = true
  try {
    const res = await fetch(`${API_URL}/api/skills/install`, {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${localStorage.getItem('poc_token')}`
      },
      body: JSON.stringify({
        userId: props.userId,
        source: installSource.value
      })
    })
    if (res.status === 401) {
      localStorage.removeItem('poc_token')
      window.location.href = '/login'
      return
    }
    if (res.ok) {
        showInstallModal.value = false
        installSource.value = ''
        fetchSkills()
    } else {
        const data = await res.json()
        alert('Failed to install skill: ' + data.error)
    }
  } catch (err) {
    alert('Failed to install skill: ' + err.message)
  } finally {
    installing.value = false
  }
}

const toggleSkill = async (skill) => {
  try {
    const res = await fetch(`${API_URL}/api/skills/${skill.name}/toggle`, {
      method: 'PATCH',
      headers: { 'Authorization': `Bearer ${localStorage.getItem('poc_token')}` }
    })
    if (res.ok) {
      skill.enabled = !skill.enabled
    } else {
      const data = await res.json()
      alert('Failed to toggle skill: ' + data.error)
    }
  } catch (err) {
    alert('Failed to toggle skill: ' + err.message)
  }
}

const removeSkill = (skill) => {
  skillToRemove.value = skill
  showRemoveModal.value = true
}

const cancelRemove = () => {
  showRemoveModal.value = false
  skillToRemove.value = null
}

const confirmRemove = async () => {
  const skill = skillToRemove.value
  if (!skill) return

  try {
    const res = await fetch(`${API_URL}/api/skills/${skill.name}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${localStorage.getItem('poc_token')}` }
    })
    if (res.ok) {
      showRemoveModal.value = false
      skillToRemove.value = null
      fetchSkills()
    } else {
      const data = await res.json()
      alert('Failed to remove skill: ' + data.error)
    }
  } catch (err) {
    alert('Failed to remove skill: ' + err.message)
  }
}

onMounted(fetchSkills)

watch(() => props.userId, fetchSkills)
</script>

<style scoped>
.skills-view {
  padding: 3rem;
  max-width: 1000px;
  margin: 0 auto;
}
.header {
  margin-bottom: 3rem;
  text-align: left;
}
.header h1 {
  font-size: 2.5rem;
  margin: 0 0 1rem 0;
  background: linear-gradient(135deg, #fff, #a0a0a0);
  background-clip: text;
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
}
.header p {
  color: #a0a0a0;
  font-size: 1.1rem;
  line-height: 1.6;
  margin: 0;
}
code {
  background: rgba(255,255,255,0.1);
  padding: 0.2rem 0.4rem;
  border-radius: 4px;
  font-family: monospace;
  font-size: 0.9em;
}

.skills-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 1.5rem;
}

.skill-card {
  background: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 16px;
  padding: 1.5rem;
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  transition: transform 0.2s, box-shadow 0.2s;
  cursor: default;
}

.skill-card:hover {
  transform: translateY(-4px);
  box-shadow: 0 10px 20px rgba(0,0,0,0.2);
  border-color: rgba(99, 102, 241, 0.4);
}

.skill-disabled {
  opacity: 0.6;
}

.skill-top {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  width: 100%;
}

.skill-icon {
  background: rgba(99, 102, 241, 0.1);
  color: var(--accent-color);
  width: 48px;
  height: 48px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  font-size: 1.5rem;
}

.skill-actions {
  display: flex;
  gap: 0.75rem;
  align-items: center;
}

.remove-btn {
  background: rgba(220, 38, 38, 0.1);
  color: #ef4444;
  border: 1px solid rgba(239, 68, 68, 0.2);
  padding: 0.4rem;
  border-radius: 8px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.2s;
}

.remove-btn:hover {
  background: #ef4444;
  color: white;
}

.disabled-badge {
  font-size: 0.7rem;
  background: #333;
  color: #aaa;
  padding: 0.2rem 0.5rem;
  border-radius: 4px;
  margin-left: 0.5rem;
  vertical-align: middle;
}

.skill-meta {
  margin-top: 0.75rem;
  font-size: 0.75rem;
  color: #555;
}

.install-btn {
  background: var(--accent-color);
  color: white;
  border: none;
  padding: 0.6rem 1.25rem;
  border-radius: 10px;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  cursor: pointer;
}
.install-btn:hover { background: var(--accent-hover); }

/* Switch Styles */
.switch {
  position: relative;
  display: inline-block;
  width: 36px;
  height: 20px;
}

.switch input { 
  opacity: 0;
  width: 0;
  height: 0;
}

.slider {
  position: absolute;
  cursor: pointer;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background-color: #333;
  -webkit-transition: .4s;
  transition: .4s;
}

.slider:before {
  position: absolute;
  content: "";
  height: 14px;
  width: 14px;
  left: 3px;
  bottom: 3px;
  background-color: white;
  -webkit-transition: .4s;
  transition: .4s;
}

input:checked + .slider {
  background-color: var(--accent-color);
}

input:focus + .slider {
  box-shadow: 0 0 1px var(--accent-color);
}

input:checked + .slider:before {
  -webkit-transform: translateX(16px);
  -ms-transform: translateX(16px);
  transform: translateX(16px);
}

.slider.round {
  border-radius: 20px;
}

.slider.round:before {
  border-radius: 50%;
}

/* Modal styles (same as PersonasView) */
.modal-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0,0,0,0.8);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
}
.modal {
  background: #1a1a1a;
  padding: 2rem;
  border-radius: 20px;
  width: 90%;
  max-width: 500px;
  border: 1px solid #333;
}
.form-group { margin: 1.5rem 0; }
.form-group label { display: block; margin-bottom: 0.5rem; font-size: 0.9rem; color: #aaa; }
.modal-input {
  width: 100%;
  background: #000;
  border: 1px solid #333;
  padding: 0.75rem;
  border-radius: 8px;
  color: white;
  outline: none;
}
.hint { display: block; margin-top: 0.5rem; font-size: 0.75rem; color: #555; }
.modal-actions { display: flex; justify-content: flex-end; gap: 1rem; }
.modal-actions button {
  border: none;
  padding: 0.6rem 1.2rem;
  border-radius: 8px;
  cursor: pointer;
  font-weight: 600;
}
.confirm-btn { background: var(--accent-color); color: white; }
.danger-btn { background: #ef4444; color: white; }
.cancel-btn { background: #333; color: white; }

.loading, .empty-state {
  text-align: center;
  padding: 4rem;
  color: #a0a0a0;
  font-size: 1.1rem;
}
</style>
