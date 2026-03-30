import { createRouter, createWebHistory } from 'vue-router'
import ChatView from './views/ChatView.vue'
import SkillsView from './views/SkillsView.vue'
import AgentsView from './views/AgentsView.vue'
import SettingsView from './views/SettingsView.vue'
import ShellView from './views/ShellView.vue'
import DesktopView from './views/DesktopView.vue'
import LoginView from './views/LoginView.vue'
import RegisterView from './views/RegisterView.vue'

const routes = [
    { path: '/login', name: 'login', component: LoginView, meta: { public: true } },
    { path: '/register', name: 'register', component: RegisterView, meta: { public: true } },
    { path: '/', name: 'newChat', component: ChatView },
    { path: '/chat/:conversationId', name: 'chat', component: ChatView, props: true },
    { path: '/skills', name: 'skills', component: SkillsView },
    { path: '/agents', name: 'agents', component: AgentsView },
    { path: '/settings', name: 'settings', component: SettingsView },
    { path: '/shell', name: 'shell', component: ShellView },
    { path: '/desktop', name: 'desktop', component: DesktopView }
]

const router = createRouter({
    history: createWebHistory(),
    routes
})

router.beforeEach((to, from, next) => {
    const isAuthenticated = localStorage.getItem('poc_token')
    if (!to.meta.public && !isAuthenticated) {
        next('/login')
    } else if (to.meta.public && isAuthenticated) {
        next('/')
    } else {
        next()
    }
})

export default router
