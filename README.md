# mcp-pm

MCP server that lets users create tasks and query project insights in the PM application directly from **Claude Desktop**, using natural language.

Claude handles intent parsing and multi-turn clarification natively. The MCP server is a stateless transport layer between Claude and the PM API, authenticated via mTLS client certificates.

---

## Architecture

```
User ──► Claude Desktop
              │  spawns via claude_desktop_config.json
              ▼
         MCP Server (Node/TypeScript, stdio)
              │  USER_EMAIL env → identity
              │  {user_email}.p12 → mTLS
              ▼
         Laravel API: POST /api/mcp/tasks
                          GET  /api/mcp/insights
```

**Identity principle:** `user_email` is never a tool argument. It is injected server-side from the `USER_EMAIL` env var (current) or an OAuth Bearer token (Phase 3). The LLM cannot influence identity.

---

## Available Tools

### `create_task`
Creates a task in the PM application.

| Field | Required | Notes |
|---|---|---|
| `project` | yes | Partial, case-insensitive match |
| `task_name` | yes | Short title |
| `overview` | yes | HTML (TinyMCE compatible) |
| `team_members` | yes | First names, e.g. `["Mario", "Jorge"]` |
| `priority` | no | `low` / `medium` / `high` — default `low` |
| `status` | no | `new` / `in_progress` / `blocked` / `done` / `cancelled` — default `new` |
| `parent_task` | no | Task ID of the parent |
| `start_date` | no | ISO 8601 (`YYYY-MM-DD`) |
| `due_date` | no | ISO 8601 (`YYYY-MM-DD`) |

### `get_project_insights`
Returns health metrics and KPIs for one or all projects.

| Field | Required | Notes |
|---|---|---|
| `project` | no | Omit for a cross-project summary |
| `team_member` | no | First name — scopes report to one developer |
| `period` | no | `this_week` / `last_week` / `this_month` / `last_month` / `custom` — default `this_month` |
| `from` / `to` | no | Required together when `period = "custom"` |
| `metrics` | no | `critical_bugs`, `tech_debt`, `velocity_trend`, `blocked_by_member` — omit for all |

---

## Ambiguity handling

When a project or member name is ambiguous, the API returns numbered options and Claude presents them to the user:

```
Found 3 projects matching "alpha":

  1. Alpha Backend
  2. Alpha Mobile
  3. Alpha Infra
  4. Other (type the exact name)

Reply with the number or type the exact name.
```

---

## Setup

### Prerequisites

- Node.js 18+
- A `.p12` client certificate for each user, issued by the PM CA
- Access to the PM Laravel API

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment

```bash
cp .env.example .env
```

Edit `.env`:

```env
NODE_ENV=production
PM_API_URL=https://pm.yourcompany.com/v1
USER_EMAIL=you@yourcompany.com
CERTS_PATH=/path/to/mcp-pm/secrets/certs
CERTS_PASSPHRASE=your-cert-passphrase
```

### 3. Add your certificate

Certificates must be named exactly as the user's email:

```
secrets/certs/
  you@yourcompany.com.p12   ← chmod 600, never committed
```

To generate a test certificate:

```bash
openssl req -x509 -newkey rsa:2048 -keyout key.pem -out cert.pem -days 365 -nodes \
  -subj "/CN=you@yourcompany.com"

openssl pkcs12 -export -out "secrets/certs/you@yourcompany.com.p12" \
  -inkey key.pem -in cert.pem -passout pass:your-cert-passphrase
```

### 4. Build

```bash
npm run build
```

### 5. Configure Claude Desktop

Edit `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "mcp-pm": {
      "command": "/Users/<user>/.nvm/versions/node/v24.13.0/bin/node",
      "args": ["/path/to/mcp-pm/dist/mcp-server/index.js"],
      "env": {
        "NODE_ENV": "production",
        "PM_API_URL": "https://pm.yourcompany.com/v1",
        "USER_EMAIL": "you@yourcompany.com",
        "CERTS_PATH": "/path/to/mcp-pm/secrets/certs"
      }
    }
  }
}
```

> **macOS note:** Use the absolute path to the `node` binary (from nvm). Claude Desktop sandboxes subprocesses and cannot read `node_modules/` from `~/Documents/`, so always point to the compiled `dist/` output, not the TypeScript source. After any code change, run `npm run build` and restart Claude Desktop.

`CERTS_PASSPHRASE` is loaded automatically from `.env` via dotenv.

---

## Local development

### Step 1 — MCP Inspector + mock PM API (no Claude Desktop needed)

```bash
# Terminal 1
npm run mock          # starts mock PM API at http://localhost:4000

# Terminal 2 — ensure NODE_ENV=development in .env
npm run inspect       # opens MCP Inspector at http://localhost:5173
```

### Step 2 — Claude Desktop + stdio + real PM API

```bash
npm run build
# Restart Claude Desktop
```

Claude Desktop spawns the server automatically. No extra terminal needed.

---

## Project structure

```
mcp-pm/
├── mcp-server/
│   ├── index.ts                  # stdio entry point (Claude Desktop)
│   ├── http-server.ts            # HTTP entry point (Phase 3 — multi-user + OAuth)
│   ├── tools/
│   │   ├── create-task.ts        # create_task tool: schema + handler + HTML sanitization
│   │   └── get-project-insights.ts
│   └── pm-client/
│       ├── http.ts               # buildMtlsAgent() — loads .p12 via node-forge
│       ├── tasks.ts              # createTask(), PmApiError
│       └── insights.ts           # getProjectInsights()
├── mock-pm-api/
│   └── index.ts                  # Local fake PM API (no mTLS)
├── dist/                         # Compiled output — what Claude Desktop runs
├── secrets/                      # .gitignore — never committed
│   └── certs/
│       └── {user_email}.p12
├── .env                          # Real values (gitignored)
└── .env.example                  # Template
```

---

## Environment variables

| Variable | Required | Description |
|---|---|---|
| `NODE_ENV` | yes | `production` enables mTLS; `development` skips it |
| `PM_API_URL` | yes | PM base URL (no trailing slash) |
| `USER_EMAIL` | yes | Email of the user running this instance |
| `CERTS_PATH` | yes (prod) | Directory containing `{user_email}.p12` files |
| `CERTS_PASSPHRASE` | yes (prod) | Passphrase to decrypt `.p12` files |

---

## Implementation phases

| Phase | Description | Status |
|---|---|---|
| 1 | Laravel endpoint `POST /api/mcp/tasks` + mTLS | ✅ Done |
| 2 | MCP server (stdio) + PM client + Claude Desktop integration | ✅ Done |
| 2a | Structured error handling — ambiguous project/members, numbered options | ✅ Done |
| 2b | Overview Markdown→HTML conversion via `marked` + DOMPurify sanitization | ✅ Done |
| 3 | HTTP transport + OAuth layer (multi-user shared server) | ⏳ Pending |
| 4 | Production cert storage (HashiCorp Vault / AWS Secrets Manager) | ⏳ Pending |
