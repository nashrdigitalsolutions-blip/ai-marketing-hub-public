# Local setup

This guide gets the full Phase 1 stack running on a single machine. Windows notes are called out where they differ.

## 1. Prerequisites

| Tool | Version | Notes |
|---|---|---|
| Node.js | 20.11+ (22 LTS recommended) | https://nodejs.org. On Windows, use the LTS installer. |
| Git | any | https://git-scm.com |
| PostgreSQL | 16 | Native install **or** Docker Desktop (see below) |
| Ollama | latest (optional for Phase 1) | https://ollama.com. Native install recommended on Windows for GPU support. |
| VS Code | optional | Extensions: Prisma, Tailwind CSS IntelliSense, ESLint |

## 2. Install dependencies

```bash
git clone <your-repo-url> social-ai-platform
```

```bash
cd social-ai-platform
```

```bash
npm install
```

The repo is an npm-workspaces monorepo, so no pnpm or yarn is needed.

## 3. Configure environment

```bash
cp .env.example .env
```

On Windows PowerShell, use `Copy-Item .env.example .env` instead.

Edit `.env`:

- `DATABASE_URL`: your PostgreSQL connection string.
- `TOKEN_ENCRYPTION_KEY`: required. Generate it with:

  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
  ```

- `AUTOMATION_API_KEY`, `META_WEBHOOK_VERIFY_TOKEN`: any long random strings.
- Leave `META_MODE=mock` until you have a Meta app (see `meta-api-setup.md`).
- Do **not** set `NODE_ENV` in `.env`. Next.js manages it, and setting it breaks `next build`.

There is a single `.env` at the repository root, shared by every workspace.

## 4. Start PostgreSQL

**Option A: Docker Desktop.** This also starts n8n.

```bash
npm run docker:up
```

**Option B: native PostgreSQL.** Create a database called `ai_marketing_hub` and set `DATABASE_URL` to match, for example `postgresql://postgres:YOUR_PASSWORD@localhost:5432/ai_marketing_hub?schema=public`.

**Option C: Supabase Free.** Use the *direct* connection string (port 5432) from Project Settings → Database. The migrations enable RLS and revoke table access from the `anon` and `authenticated` roles, so Supabase's auto-generated REST API cannot read your data.

## 5. Create tables and demo data

```bash
npm run setup
```

This runs `prisma generate`, then `prisma migrate deploy` (the schema, Row Level Security, then the Phase 2 publishing and token-check columns), then seeds the demo data. The seed creates:

- The **Demo Agency** workspace with 3 brands (skincare, streetwear, café), 6 simulated Instagram/Facebook accounts, products and inventory, 60 days of posts and ad metrics, inbox conversations, leads, opportunities, approvals and 10 automation workflows.
- A second tenant, **Rival Tenant Ltd**, used by the tenant-isolation tests.
- 5 users, one per role, all with the same password (`DEMO_PASSWORD` from `.env`, or a random one the seed prints once): `owner@`, `admin@`, `manager@`, `agent@` and `viewer@demo.local`.

**Updating an existing install** (for example after pulling Phase 2): run `npm install`, then `npm run db:deploy`. It only applies new migrations and keeps your data.

To recreate just the demo organizations later:

```bash
npm run db:seed:fresh
```

## 6. Run the app

```bash
npm run dev
```

Open http://localhost:3000. For a production build:

```bash
npm run build
```

```bash
npm start
```

### Background publisher

Scheduled posts are published by a separate process. In a second terminal:

```bash
npm run worker
```

It checks every `PUBLISHER_INTERVAL_SECONDS` (default 30), publishes what is due, runs the AI support agent on any inbox messages a webhook couldn't process right away, turns due lead follow-ups into tasks, refreshes stale lead scores and, every 10 minutes, syncs ad accounts whose insights are older than 6 hours. It also expires overdue approvals and notifies approvers about new ones (every pass), gives failed publications one more try for temporary errors (every 15 minutes), writes due daily/weekly/monthly reports (every 10 minutes) and checks account token health (hourly). You can run more than one; each post is claimed atomically, so nothing is published twice. "Publish now" and "Retry" in the app don't need the worker.

Without a long-running process (for example on Windows, or on a host like Vercel), run one pass on a schedule instead:

- **Windows Task Scheduler:** create a task that runs every 5 minutes in the project folder: `npm run worker:once`.
- **HTTP:** set `CRON_SECRET` in `.env` (at least 16 characters), then call `GET /api/v1/cron/publish` with `Authorization: Bearer <CRON_SECRET>` from n8n, cron or Vercel Cron.

In mock mode nothing is sent to Meta: publications are simulated and labelled. Put `[simulate-failure]` in a caption to see the retry flow.

### Trying the inbox

In mock mode, open **Unified Inbox → Simulate message**, pick an account and send a sample (a price question, a complaint, a Roman Urdu delivery question). The AI agent answers, asks for approval or escalates, depending on the message and the brand's *Support agent* settings in **AI Agents**. Put `[simulate-failure]` in a reply to see the failed-send and retry flow.

### Trying the CRM

Simulate a buying message in the inbox, for example *"I want to buy 2 Masala Chai Box today, my number is 03001234567"*. A lead appears in **CRM & Leads** with its score and the reasons for it; a hot lead also gets a follow-up task and a bell notification. Add a deal from the lead drawer, then drag it across **Sales Pipeline**.

## 7. Local AI with Ollama

1. Install Ollama from https://ollama.com. It runs as a background service on port 11434.
2. Pull the default model (about 2 GB, runs on CPU with 8 GB RAM):

   ```bash
   ollama pull llama3.2:3b
   ```

3. Optional larger models, for better Urdu and Roman Urdu output if you have 16 GB+ RAM or a GPU: `qwen2.5:7b`, `llama3.1:8b`, `gemma2:9b`. Set `OLLAMA_MODEL` in `.env`. Per-brand, per-agent model selection arrives with the AI Agents module.
4. Check **Settings → System status**. It lists the installed models and tells you if the configured one is missing.

No GPU or no Ollama? Set `AI_PROVIDER=mock`. AI output is then deterministic and labelled *Simulated* everywhere.

## 8. n8n (self-hosted automation)

`npm run docker:up` starts n8n at http://localhost:5678. To run it without Docker:

```bash
npx n8n
```

The worker already runs every workflow on its own; n8n is optional and lets you schedule, chain or forward them (for example by email).

1. Set `AUTOMATION_API_KEY` in `.env` to a random string of at least 24 characters:

```bash
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
```

2. Start n8n with that file so the container receives the key (it gets only `AIMH_API_KEY` and `AIMH_API_BASE_URL`):

```bash
docker compose --env-file .env -f infrastructure/docker-compose.yml up -d n8n
```

3. Open http://localhost:5678, then **Workflows → Import from file** and pick each of the ten files in `automations/`. Activate the ones you want.

Each workflow calls `POST /api/v1/automation/workflows/<key>/run` with `Authorization: Bearer <key>`. Turning a workflow off on the *Automation Workflows* page makes its n8n runs skip. See `automations/README.md` for details. The files never contain database credentials or Meta tokens.

## 9. Tests and checks

```bash
npm test
```

```bash
npm run typecheck
```

```bash
npm run lint
```

`npm test` includes database-backed tests (tenant isolation, every phase's workflows) and a static check that every API route declares its access rules. The database tests run when `DATABASE_URL` is set and the seed data exists.

### End-to-end tests

The Playwright suite drives the real app in a browser: sign-in, roles, content → approval → publishing, the inbox, workflows and reports, API security (401/403/404, CSRF, body limits, headers, webhook signatures) and every page on desktop and on a phone, with the Content Security Policy on. It needs the demo data and a production build:

```bash
npm run build
```

```bash
npx playwright install chromium
```

```bash
npm run test:e2e
```

Playwright starts the app on port 3100 in mock mode with test-only secrets, so your own `.env` keys are not used. Tests create their own records (titles start with `E2E`), so you can run them repeatedly against the dev database. To test an app that is already running, set `E2E_BASE_URL` (the tests that need the test-only secrets are then skipped).

Before a public deployment also run `npm run check:prod` (see `docs/deployment.md`).

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Environment variable not found: DATABASE_URL` | `.env` must be at the repo root. Run commands from the root through the npm scripts. |
| `<Html> should not be imported outside of pages/_document` during build | Remove `NODE_ENV` from `.env`. |
| `P1001: Can't reach database server` | PostgreSQL isn't running, or the host/port/password in `DATABASE_URL` is wrong. |
| Login returns "Too many requests" | The per-IP login rate limit (10 per minute by default) was hit. Wait a minute. |
| "Account temporarily locked" | 5 wrong passwords lock the account for 15 minutes. |
| System status shows Ollama unreachable | Start the Ollama app or service, or set `AI_PROVIDER=mock`. |
| Port 3000 in use (Windows) | Find the process with `netstat -ano \| findstr :3000`, then end it in Task Manager. |
