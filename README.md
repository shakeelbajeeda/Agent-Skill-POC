# Agent Skills POC

A multi-user AI agent platform where each user gets an isolated cloud sandbox (Fly.io) with pluggable skills, persona customization, and real-time task execution.

## Architecture

```mermaid
flowchart LR
    U[User] --> FE[Vue 3 Frontend :5173]
    FE --> API[Express API :3000]
    API --> DB[(MongoDB)]
    API --> LLM[DashScope LLM API]
    API --> FLY[Fly.io Sandbox]
    FLY --> EXEC[Skill Execution]
    FLY --> VNC[Desktop VNC :6080]
    FLY --> TTY[Terminal ttyd :7681]
```

Each user gets a dedicated Fly.io machine with:
- An Express API (port 8080) for task execution
- A virtual desktop via Xvfb + XFCE4 + noVNC (port 6080)
- A web terminal via ttyd (port 7681)

## Features

- **Isolated Sandboxes** — Each user gets their own Fly.io machine with full Linux environment
- **Pluggable Skills** — Install skills from GitHub, Clawhub.ai, Skills.sh, or direct URLs
- **Persona System** — Customize agent behavior via identity.md, soul.md, tools.md, user.md, memory.md
- **Real-Time Streaming** — Task progress via Server-Sent Events (SSE)
- **Terminal Access** — Browser-based shell to the sandbox machine
- **Desktop Access** — Full GUI via noVNC in the browser
- **File Artifacts** — Upload files to tasks, download generated outputs
- **Conversation Persistence** — MongoDB-backed chat history with 20-message context window
- **Encrypted Secrets** — User environment variables stored with AES-256-CBC encryption
- **Command Whitelisting** — Skills declare allowed commands via `allowed-tools` in SKILL.md

## Skill Execution Pipeline

When a user sends a message, the backend runs a **3-step LLM pipeline**:

### Step 1: Semantic Selection
The LLM receives all skill names + descriptions as XML and decides which skill matches the user's intent.

```
User: "What's the weather in Tokyo?"
LLM Output: <selected_skill>weather_lookup</selected_skill>
```

If no skill matches, the LLM replies conversationally.

### Step 2: Command Generation
The selected skill's `SKILL.md` is read and injected into a second LLM call. The LLM generates the exact command to run based on the skill's instructions and scripts.

### Step 3: Remote Execution & Response
The command is sent to the user's Fly.io sandbox, executed securely with `child_process.spawn` (shell: false, parsed via `string-argv`), and the output is fed into a final LLM call to generate the user-facing response.

## Tech Stack

| Layer | Tech |
|-------|------|
| Frontend | Vue 3 + Vite + Vue Router |
| Backend | Node.js + Express |
| Database | MongoDB + Mongoose |
| LLM | DashScope API (Alibaba Cloud, OpenAI-compatible) |
| Sandbox | Fly.io Machines (Docker) |
| Auth | JWT + bcrypt |
| Encryption | AES-256-CBC |
| Desktop | Xvfb + XFCE4 + x11vnc + noVNC |
| Terminal | ttyd |
| Skill Format | SKILL.md (YAML frontmatter) + scripts/ |

## Project Structure

```
├── server/                  # Express API backend
│   ├── index.js             # Server entrypoint
│   ├── routes/
│   │   ├── auth.js          # Register & login
│   │   ├── chat.js          # Chat messages & SSE streaming
│   │   ├── conversations.js # Conversation CRUD
│   │   ├── skills.js        # Skill install/toggle/delete
│   │   ├── agents.js        # Persona management
│   │   ├── user.js          # User settings & env vars
│   │   └── machine.js       # Sandbox lifecycle & task dispatch
│   ├── lib/
│   │   ├── llmHandler.js    # 3-step LLM pipeline
│   │   ├── FlyManager.js    # Fly.io machine orchestration
│   │   ├── skillExecutor.js # Remote skill execution
│   │   ├── SkillFetcher.js  # Fetch skills from GitHub/URLs
│   │   ├── skillLoader.js   # Scan filesystem for SKILL.md
│   │   ├── SkillPolicy.js   # Command whitelisting
│   │   ├── AgentInstaller.js# Persona installation
│   │   ├── AgentParser.js   # Persona file parser
│   │   ├── authMiddleware.js# JWT auth middleware
│   │   ├── crypto.js        # AES-256-CBC encryption
│   │   ├── db.js            # MongoDB connection
│   │   └── taskBus.js       # EventEmitter for task events
│   └── models/
│       ├── User.js          # User profile + machine state
│       ├── Agent.js         # Persona/agent config
│       ├── Conversation.js  # Chat history
│       ├── Task.js          # Task execution state
│       └── UserSkill.js     # Installed skill metadata
├── client/                  # Vue 3 frontend
│   ├── src/
│   │   ├── App.vue          # Main layout + sidebar
│   │   ├── router.js        # Route definitions
│   │   └── views/
│   │       ├── ChatView.vue     # Conversation UI
│   │       ├── SkillsView.vue   # Skill management
│   │       ├── AgentsView.vue   # Persona editor
│   │       ├── SettingsView.vue # Env var config
│   │       ├── ShellView.vue    # Terminal access
│   │       ├── DesktopView.vue  # VNC desktop
│   │       ├── LoginView.vue    # Login page
│   │       └── RegisterView.vue # Registration page
│   └── .env                 # VITE_API_URL
└── agent-sandbox/           # Fly.io sandbox image
    ├── Dockerfile           # Python 3.11 + Node 20 + XFCE4
    ├── sandbox.js           # Sandbox Express API
    ├── agent-api.js         # File tracking & command safety
    ├── dispatch.js          # Task dispatch worker
    ├── start.sh             # Process startup script
    └── fly.toml             # Fly.io deployment config
```

## Setup

### Prerequisites
- Node.js 20+
- MongoDB (local or remote)
- Fly.io account (for sandbox machines)

### 1. Server

```bash
cd server
npm install
cp .env.example .env   # Configure environment variables
node index.js
```

### 2. Client

```bash
cd client
npm install
npm run dev
```

### 3. Sandbox (Fly.io)

```bash
cd agent-sandbox
fly deploy
```

## Environment Variables

### Server (`server/.env`)

| Variable | Required | Description |
|----------|----------|-------------|
| `MONGODB_URI` | No | MongoDB connection string (default: `localhost:27017/agent-skills-poc`) |
| `PORT` | No | Server port (default: `3000`) |
| `DASHSCOPE_API_KEY` | Yes | Alibaba Cloud DashScope API key for LLM |
| `OPENAI_API_KEY` | No | OpenAI API key (passed to sandbox for skill use) |
| `JWT_SECRET` | Yes | Secret for JWT token signing |
| `ENCRYPTION_KEY` | Yes | Key for AES-256-CBC encryption of user env vars |
| `SANDBOX_AUTH_TOKEN` | Yes | Shared auth token between server and sandbox |
| `FLY_API_TOKEN` | Yes | Fly.io API token for machine management |
| `FLY_APP_NAME` | Yes | Fly.io application name |
| `AGENT_SERVER_URL` | Yes | Public URL of this server (for sandbox callbacks) |
| `GITHUB_TOKEN` | No | GitHub token for private repo skill fetching |
| `MACHINE_IDLE_TIMEOUT_MINUTES` | No | Sandbox auto-stop timeout (default: `2`) |

### Client (`client/.env`)

| Variable | Description |
|----------|-------------|
| `VITE_API_URL` | Backend API URL (default: `http://localhost:3000`) |

## API Endpoints

### Auth
- `POST /api/auth/register` — Create account
- `POST /api/auth/login` — Login, receive JWT

### Chat
- `POST /api/chat` — Send message (supports file uploads)
- `GET /api/chat/:taskId/stream` — SSE stream for task progress
- `GET /api/chat/:taskId` — Get task details

### Conversations
- `GET /api/conversations` — List conversations
- `GET /api/conversations/:id` — Get conversation
- `DELETE /api/conversations/:id` — Delete conversation
- `DELETE /api/conversations` — Delete all conversations

### Skills
- `GET /api/skills` — List installed skills
- `POST /api/skills/install` — Install skill from source
- `PATCH /api/skills/:name/toggle` — Toggle skill on/off
- `DELETE /api/skills/:name` — Remove skill

### Agents
- `GET /api/agents` — List agents
- `POST /api/agents` — Create agent
- `GET /api/agents/:id` — Get agent
- `PATCH /api/agents/:id` — Update agent
- `POST /api/agents/:id/install-from-source` — Install persona from source

### Settings
- `GET /api/user/settings` — Get user settings
- `POST /api/user/settings` — Update environment variables

### Machine
- `GET /api/machine/bootstrap/:userId` — Start/get sandbox machine
- `POST /api/machine/task/:taskId` — Submit task to sandbox
- `POST /api/machine/task/:taskId/cancel` — Cancel running task
- `GET /api/machine/vnc/:userId` — Get VNC connection URL
- `GET /api/machine/sandbox-health` — Health check

## Skill Format

Each skill is a directory containing a `SKILL.md` file with YAML frontmatter:

```markdown
---
name: my-skill
description: What this skill does
allowed-tools:
  - Bash(node:*)
  - Bash(python:*)
---

## Instructions for the LLM on how to use this skill...
```

Skills can include a `scripts/` directory with executable code. Install skills from:
- GitHub repos
- Clawhub.ai registry
- Skills.sh repositories
- Direct URLs

## Security

- **Sandbox isolation** — Each user's code runs in a dedicated Fly.io machine
- **No shell execution** — Commands use `child_process.spawn` with `shell: false`
- **Command whitelisting** — Skills declare allowed command prefixes via `allowed-tools`
- **Dangerous command blocking** — `rm -rf /`, `mkfs`, `dd`, `shutdown`, fork bombs are blocked
- **Encrypted env vars** — User secrets encrypted at rest with AES-256-CBC
- **JWT authentication** — Token-based auth with 7-day expiration
