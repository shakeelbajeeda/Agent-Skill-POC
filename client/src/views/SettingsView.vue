<template>
  <div class="settings-container">
    <header class="settings-header">
      <h1>Environment Variables</h1>
      <p class="subtitle">These variables are injected into your personal Fly.io machine at runtime.</p>
    </header>

    <div class="settings-card">
      <div v-if="loading" class="loading-state">
        <div class="spinner"></div>
        <span>Loading your settings...</span>
      </div>

      <div v-else class="settings-content">
        <div class="env-list">
          <div v-if="Object.keys(envVars).length === 0 && !isAdding" class="empty-state">
            <svg viewBox="0 0 24 24" width="48" height="48" stroke="currentColor" stroke-width="1.5" fill="none">
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
              <line x1="12" y1="8" x2="12" y2="16"></line>
              <line x1="8" y1="12" x2="16" y2="12"></line>
            </svg>
            <p>No environment variables configured yet.</p>
          </div>

          <transition-group name="list">
            <div v-for="(value, key) in envVars" :key="key" class="env-item">
              <div class="env-key">
                {{ key }}
                <span v-if="isSensitive(key)" class="sensitive-badge" title="This variable is AES-256-CBC encrypted at rest">
                  <svg viewBox="0 0 24 24" width="10" height="10" stroke="currentColor" stroke-width="3" fill="none"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>
                  Encrypted
                </span>
              </div>
              <div class="env-value">
                <input 
                  type="password" 
                  :value="value" 
                  readonly 
                  class="masked-input"
                />
              </div>
              <div class="env-actions">
                <button @click="removeVar(key)" class="action-btn delete" title="Remove">
                  <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                </button>
              </div>
            </div>
          </transition-group>

          <div v-if="isAdding" class="env-item new-item-form">
            <input 
              v-model="newKey" 
              placeholder="VARIABLE_NAME" 
              class="form-input key-input"
              @keyup.enter="focusValue"
              ref="keyInput"
            />
            <input 
              v-model="newValue" 
              placeholder="Value" 
              type="text"
              class="form-input value-input"
              @keyup.enter="saveNewVar"
              ref="valueInput"
            />
            <div class="env-actions">
              <button @click="saveNewVar" class="action-btn save" :disabled="!newKey || !newValue">
                <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none"><polyline points="20 6 9 17 4 12"></polyline></svg>
              </button>
              <button @click="cancelAdd" class="action-btn cancel">
                <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
              </button>
            </div>
          </div>
        </div>

        <div class="footer-actions">
          <button v-if="!isAdding" @click="startAdding" class="add-btn">
            <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
            Add Variable
          </button>
          
          <button 
            @click="saveAll" 
            class="save-all-btn" 
            :disabled="saving"
          >
            <span v-if="saving">Saving...</span>
            <span v-else>Save All Changes</span>
          </button>
        </div>
      </div>
    </div>

    <div v-if="notification" class="notification" :class="notification.type">
      {{ notification.message }}
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted, watch } from 'vue'

const props = defineProps(['userId'])
const envVars = ref({})
const hasSensitiveVars = ref(false)
const loading = ref(true)
const saving = ref(false)
const isAdding = ref(false)
const newKey = ref('')
const newValue = ref('')
const notification = ref(null)

const keyInput = ref(null)
const valueInput = ref(null)

const API_URL = import.meta.env.VITE_API_URL || ''

const fetchSettings = async () => {
  loading.value = true
  try {
    const res = await fetch(`${API_URL}/api/user/settings`, {
      headers: { 'Authorization': `Bearer ${localStorage.getItem('poc_token')}` }
    })
    if (res.status === 401) {
      localStorage.removeItem('poc_token')
      window.location.href = '/login'
      return
    }
    const data = await res.json()
    envVars.value = data.envVars || {}
    hasSensitiveVars.value = data.hasSensitiveVars || false
  } catch (err) {
    showNotification('Failed to load settings', 'error')
  } finally {
    loading.value = false
  }
}

const isSensitive = (key) => {
  const sensitiveKeys = ['OPENAI_API_KEY', 'JINA_API_KEY', 'ANTHROPIC_API_KEY', 'GITHUB_TOKEN', 'GOOGLE_API_KEY'];
  return sensitiveKeys.includes(key.toUpperCase()) || 
         key.toUpperCase().includes('KEY') || 
         key.toUpperCase().includes('TOKEN') || 
         key.toUpperCase().includes('SECRET');
}

const showNotification = (message, type = 'success') => {
  notification.value = { message, type }
  setTimeout(() => {
    notification.value = null
  }, 3000)
}

const startAdding = () => {
  isAdding.value = true
  setTimeout(() => keyInput.value?.focus(), 50)
}

const focusValue = () => {
  valueInput.value?.focus()
}

const cancelAdd = () => {
  isAdding.value = false
  newKey.value = ''
  newValue.value = ''
}

const saveNewVar = () => {
  if (!newKey.value || !newValue.value) return
  
  // Clean up key (uppercase, no spaces)
  const cleanKey = newKey.value.trim().toUpperCase().replace(/\s+/g, '_')
  
  envVars.value[cleanKey] = newValue.value
  cancelAdd()
}

const removeVar = (key) => {
  const newObj = { ...envVars.value }
  delete newObj[key]
  envVars.value = newObj
}

const saveAll = async () => {
  saving.value = true
  try {
    const res = await fetch(`${API_URL}/api/user/settings`, {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${localStorage.getItem('poc_token')}`
      },
      body: JSON.stringify({ envVars: envVars.value })
    })
    if (res.status === 401) {
      localStorage.removeItem('poc_token')
      window.location.href = '/login'
      return
    }
    
    if (res.ok) {
      showNotification('Settings saved successfully!')
    } else {
      throw new Error('Server error')
    }
  } catch (err) {
    showNotification('Failed to save settings', 'error')
  } finally {
    saving.value = false
  }
}

watch(() => props.userId, fetchSettings)
onMounted(fetchSettings)
</script>

<style scoped>
.settings-container {
  max-width: 800px;
  margin: 0 auto;
  padding: 2.5rem 1.5rem;
}

.settings-header {
  margin-bottom: 2rem;
}

.settings-header h1 {
  font-size: 1.8rem;
  font-weight: 700;
  margin-bottom: 0.5rem;
  background: linear-gradient(135deg, #fff 0%, #a5b4fc 100%);
  background-clip: text;
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
}

.env-key {
  font-family: 'JetBrains Mono', monospace;
  font-weight: 600;
  font-size: 0.85rem;
  min-width: 200px;
  color: #a5b4fc;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.sensitive-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  font-size: 0.65rem;
  color: #10b981;
  background: rgba(16, 185, 129, 0.1);
  padding: 0.1rem 0.4rem;
  border-radius: 4px;
  width: fit-content;
}

.subtitle {
  color: #888;
  font-size: 0.95rem;
}

.settings-card {
  background: #1a1a1a;
  border: 1px solid #2a2a2a;
  border-radius: 16px;
  overflow: hidden;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.3);
}

.loading-state {
  padding: 4rem;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
  color: #666;
}

.spinner {
  width: 32px;
  height: 32px;
  border: 3px solid rgba(99, 102, 241, 0.1);
  border-top-color: var(--accent-color);
  border-radius: 50%;
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.empty-state {
  padding: 4rem 2rem;
  text-align: center;
  color: #555;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
}

.env-list {
  padding: 1.5rem;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.env-item {
  display: flex;
  align-items: center;
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid rgba(255, 255, 255, 0.05);
  padding: 0.85rem 1rem;
  border-radius: 10px;
  gap: 1rem;
}

.env-key {
  font-family: 'JetBrains Mono', monospace;
  font-weight: 600;
  font-size: 0.85rem;
  min-width: 200px;
  color: #a5b4fc;
}

.env-value {
  flex: 1;
}

.masked-input {
  width: 100%;
  background: transparent;
  border: none;
  color: #666;
  font-family: inherit;
  font-size: 1.2rem;
  letter-spacing: 0.2rem;
  pointer-events: none;
}

.env-actions {
  display: flex;
  gap: 0.5rem;
}

.action-btn {
  background: rgba(255, 255, 255, 0.05);
  border: none;
  border-radius: 6px;
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  color: #888;
  transition: all 0.2s;
}

.action-btn:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
}

.action-btn.delete:hover {
  background: rgba(239, 68, 68, 0.15);
  color: #ef4444;
}

.action-btn.save {
  background: rgba(16, 185, 129, 0.15);
  color: #10b981;
}

.action-btn.save:disabled {
  opacity: 0.3;
  cursor: not-allowed;
}

.new-item-form {
  background: rgba(99, 102, 241, 0.05);
  border: 1px dashed rgba(99, 102, 241, 0.3);
}

.form-input {
  background: rgba(0, 0, 0, 0.2);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 6px;
  padding: 0.5rem 0.75rem;
  color: #fff;
  font-size: 0.85rem;
}

.key-input {
  min-width: 200px;
  font-family: 'JetBrains Mono', monospace;
  text-transform: uppercase;
}

.value-input {
  flex: 1;
}

.footer-actions {
  padding: 1.5rem;
  background: rgba(0, 0, 0, 0.1);
  border-top: 1px solid rgba(255, 255, 255, 0.03);
  display: flex;
  justify-content: space-between;
}

.add-btn {
  background: transparent;
  border: 1px dashed #444;
  color: #888;
  padding: 0.6rem 1rem;
  border-radius: 8px;
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.9rem;
  transition: all 0.2s;
}

.add-btn:hover {
  border-color: #666;
  color: #fff;
}

.save-all-btn {
  background: var(--accent-color);
  color: #fff;
  border: none;
  padding: 0.6rem 1.5rem;
  border-radius: 8px;
  font-weight: 600;
  cursor: pointer;
  transition: transform 0.1s, opacity 0.2s;
}

.save-all-btn:active {
  transform: scale(0.98);
}

.save-all-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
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
  animation: slideIn 0.3s ease-out;
}

@keyframes slideIn {
  from { transform: translateX(100%); opacity: 0; }
  to { transform: translateX(0); opacity: 1; }
}

.list-enter-active,
.list-leave-active {
  transition: all 0.4s ease;
}
.list-enter-from {
  opacity: 0;
  transform: translateY(10px);
}
.list-leave-to {
  opacity: 0;
  transform: scale(0.95);
}
</style>
