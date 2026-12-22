# AI Marketing Hub

A self-hosted, zero-budget platform for running 5–10 Instagram and Facebook business accounts from one dashboard. It uses local AI agents (through Ollama) for content, customer support, sales, leads, comments, ads and reporting. Important actions always wait for a human approval.

![Dashboard](docs/screenshots/dashboard.png)

## Status: all 8 phases complete

| Phase | Scope | Status |
|---|---|---|
| **1** | Project structure, dashboard, database, authentication & RBAC | ✅ **Done** |
| **2** | Brand management, brand knowledge, Meta OAuth account connections | ✅ **Done** |
| **3** | Content Studio, content calendar, background publisher | ✅ **Done** |
| **4** | Unified inbox, AI support agent, Meta webhooks | ✅ **Done** |
| **5** | CRM, lead scoring, sales pipeline | ✅ **Done** |
| **6** | Comment automation, Meta Ads analytics | ✅ **Done** |
| **7** | Approval Center, analytics & reports, n8n workflows | ✅ **Done** |
| **8** | Security hardening, end-to-end tests, deployment | ✅ **Done** |

**What works today:**
- Sign-up creates a workspace. There are secure server-side sessions, account lockout, rate limiting and an audit log.
- Five roles (Owner, Admin, Manager, Agent, Viewer) with permission checks on every API route and page.
- The complete 27-table PostgreSQL schema: tenant-scoped, indexed, with Row Level Security enabled on every table.
- The multi-brand dashboard: KPIs, trends, lead pipeline, ad spend, work queues, brand comparison and account health. It is filtered by the brand and account selectors in the top bar.
- Settings: profile and password, workspace settings (including a daily ad-spend hard limit), team and role management, active sessions, audit log, and a live system-status page (database, Ollama, Meta mode, encryption).
- An AI provider layer: Ollama, or a mock provider whose output is labelled as simulated. It includes prompt-injection defences.
- **Brand Knowledge** (Phase 2): create, edit and archive brands (logo, website, colours, voice, audience, language, contact details); products with prices, SKUs and stock levels with low-stock warnings; shipping and return policies; FAQs and other knowledge entries. An *AI context* tab shows the exact, brand-only text the AI agents receive.
- **Social Accounts** (Phase 2): connect Facebook Pages and their linked Instagram professional accounts through official Meta OAuth (live mode) or the Mock Social API (mock mode). Shows connection and token status with expiry warnings, checks tokens with Meta's `debug_token`, reconnects, disconnects (deleting the stored token), and chooses which accounts are selected for publishing. Tokens are AES-256-GCM encrypted and never reach the browser.
- **Content Studio** (Phase 3): the AI writes captions, promotional copy, product descriptions, Reel scripts, carousel slides, post ideas, hashtags, CTAs and multi-day content calendars in English, Urdu or Roman Urdu, for Instagram and/or Facebook. Inputs: brand, product, platform, objective, audience, format, tone, language and notes. The AI sees only that brand's knowledge and live catalogue; every draft is checked for prices, discounts, stock, delivery or policy claims the knowledge doesn't support, and these are flagged before approval. Generate, regenerate, edit (per-platform captions, slides, script, media), save draft, submit for approval, approve/reject, schedule, publish now, duplicate, delete and live Instagram/Facebook previews.
- **Content Calendar** (Phase 3): month, week, day and list views in the workspace timezone; drag-and-drop rescheduling; drag approved posts from *Ready to schedule* onto a day; schedule to several accounts at once with a posting time; daily/weekly/monthly repeats; publishing status per account; a failed-posts banner with one-click retry.
- **Background publisher** (Phase 3): `npm run worker` publishes due posts (or call `/api/v1/cron/publish` from n8n/cron). One row per post × account plus an atomic claim means a post is never published twice; temporary errors retry with backoff (1, 5, 15 min); a write whose outcome is unknown is never re-sent automatically. Live mode uses the official Pages API and Instagram Content Publishing API; mock mode simulates publishing and labels it.
- **Unified Inbox** (Phase 4): Instagram DMs, Messenger and Facebook/Instagram comments in one queue, with views (needs reply, approvals, escalated, mine, resolved), search, channel filter, assignment, conversation history and a customer profile (contact details, tags, notes, consent, linked leads, other conversations). Meta webhooks are signature-verified and deduplicated by message ID; replies go out through the official Send API and comment-reply endpoints. The **24-hour messaging window** is enforced (human agents get 7 days with the `HUMAN_AGENT` tag); outside it, sending is blocked. Each conversation has an **AI / Human mode** switch. Use *Simulate message* to try it in mock mode.
- **AI support agent** (Phase 4): classifies intent (FAQ, product, price, availability, delivery, order status, complaint, refund, spam…), language (English, Urdu, Roman Urdu) and sentiment, then drafts a reply only from the brand's knowledge, products and stock, with a confidence score and its reasoning. Routine questions above the brand's threshold (default 85%) are sent automatically; everything else waits for approval in the thread (*Approve & send / Edit / Reject*). Complaints, refund requests and order-status questions (no order system is connected yet) are always **escalated to a human**, with the AI draft kept as a suggestion. It never invents prices, stock, discounts or policies, never sends bulk messages, and respects withdrawn consent. Without Ollama it uses a labelled simulated agent.
- **AI Agents** (Phase 4): per-brand agent switches, auto-reply on/off, confidence threshold, engine (Ollama or simulated), model, creativity and extra guidance; local-AI status, last-7-day support stats and recent agent activity.
- **CRM & Leads** (Phase 5): the lead agent creates and updates leads from DMs and comments that show buying intent (wants to buy, price, stock, delivery or product questions). It saves only what the customer shares (phone, email, budget, timeframe) and never overwrites details a person entered. Each lead has an **explainable score** (0–100, with every point listed under *Why this score*) and a category: **Hot** (70+), **Warm** (40+) or **Cold**. Scores decay with inactivity. Statuses are New → Contacted → Qualified → Proposal → Won / Lost (lost needs a reason). Search and filter by category, status, source, owner and follow-up date; a lead drawer has details, score breakdown, follow-up tasks, deals and a timeline with notes. A hot lead automatically gets a follow-up task and notifies its owner (or the managers). Managers can **export CSV** (formula-safe, audited); viewers see masked phone numbers and emails.
- **Follow-ups & notifications** (Phase 5): follow-up tasks (due 2 h / 24 h / 72 h for hot / warm / cold leads) with *mine, overdue, today, upcoming, done* views. The worker turns due follow-up dates into tasks and refreshes stale scores. The bell in the top bar shows hot leads, assignments, due follow-ups and pending approvals.
- **Sales Pipeline** (Phase 5): a Kanban of deals (Discovery → Proposal → Negotiation → Won / Lost) with drag-and-drop (or a stage menu on mobile and keyboard). Deal value defaults to the catalogue price × quantity, and each stage has a default win probability. KPIs show open pipeline, weighted forecast, won this month and win rate. Moving a deal keeps the lead's status in sync.
- **AI sales agent** (Phase 5): for buying intent it shares the product's real price, stock and official product/checkout link, then asks one qualifying question. If the product is out of stock it suggests in-stock alternatives; if no product is named it recommends up to three in-stock products. It is consultative: it never pressures, never promises a sale and never offers a discount. Discount requests always go to a person for approval.
- **Comments** (Phase 6): Facebook and Instagram comments arrive through signed webhooks and the **Comment agent** classifies each one: product questions are answered publicly in one or two sentences from brand knowledge only, interested buyers are saved as leads, complaints go to a person (the AI draft stays a suggestion) and spam is identified. Spam is **hidden through Meta's official moderation API only when the brand's Comment agent is in auto mode**; otherwise it waits under *Spam to review*. Views: needs attention, buyers, questions, complaints, spam, hidden. A team member can hide/unhide any comment and send one **private reply** per comment (Meta's Private Replies: one per comment, within 7 days, never when consent is withdrawn) with an AI-suggested draft. Nothing is ever sent as bulk messages to commenters.
- **Ad Campaigns** (Phase 6): connect ad accounts through official Meta OAuth (`ads_read`, `ads_management`) or a simulated account in mock mode. Shows spend, impressions, clicks, CTR, CPC, CPM, leads, conversions and cost per lead with period-over-period change (7/14/30/60 days), a daily trend, the workspace spend-limit meter and a campaign table with status, budget, limit and a 0–100 health score. The **Ads agent** runs a transparent rules-based analysis (delivery, CTR, CPL vs the workspace average, trends, budget pacing) and recommends: raise or lower the budget, pause, resume or refresh the creative. It also writes grounded **ad copy** variants and creative ideas in English, Urdu or Roman Urdu, flagging unsupported prices or claims.
- **Ad spend safety** (Phase 6): lowering a budget and pausing apply at once (ads managers). **Raising a budget, resuming or launching always becomes a financial approval** that only an owner or admin can approve; on approval the change is sent to Meta and stored only after Meta confirms it. A **budget guard** rejects anything above the campaign's own limit or the workspace's daily limit — checked when requested and again when executed. New campaigns are local drafts until a launch is approved; live launches are created **paused** on Meta (add ad sets and ads in Ads Manager). The app never claims a launch Meta did not confirm. The worker (and `/api/v1/cron/publish`) refreshes ad insights every 6 hours.
- **Approval Center** (Phase 7): one queue for every request that needs a person: content publishing, AI replies, sales offers, ad campaigns, budget changes and important customer actions. Each request shows a preview (post, reply, budget before/after with the campaign and workspace limits), the AI's reasoning, the brand and account, risk level and execution status. Approvers can **edit** before approving (caption, reply text, proposed budget, summary), approve or reject with a note, and bulk-approve **low-risk** items only. Financial requests (ads, budgets, sales offers) need an owner or admin; others need a manager. Requests expire on time (AI replies at the end of Meta's 24-hour window) and anything they held is released (the post or reply goes back to draft, a launch back to draft). Approvers get an in-app notification for each new request.
- **Analytics & AI reports** (Phase 7): 1/7/30/90-day views with 15 KPIs, trends, brand and account comparison, top posts, performance by content type and campaign performance. **Daily, weekly and monthly reports** are built from rules (headline, highlights, concerns, recommended actions); when Ollama is available an AI summary is added, and it is **discarded if it mentions any number that isn't in the data**. Simulated data is always marked. The worker writes yesterday's report automatically.
- **Automation Workflows** (Phase 7): the ten workflows (publishing, inbox, lead qualification, comments, ads analytics, daily report, approval notifications, publishing retry, account health, lead follow-ups) with on/off switches, *Run now*, last status and run history. The same runs can be triggered by **self-hosted n8n**: ten importable JSON files in `automations/` call this app's API with `AUTOMATION_API_KEY` and contain no database credentials or Meta tokens. Workflows never approve anything; failed publications get exactly one extra retry, and only for temporary errors.
- **Testing, security and deployment** (Phase 8): a Playwright end-to-end suite (sign-in, roles, content → approval → publishing, inbox, workflows, API security, every page on desktop and phone) alongside the unit and database tests; a test that fails if any API route lacks an access rule; Content-Security-Policy, HSTS and other security headers; `npm run check:prod` to catch unsafe settings before going public; a Docker image that runs the app, worker and migrations; free GitHub Actions CI; and `npm run db:backup` for nightly backups. See `docs/security.md` and `docs/deployment.md`.

![Unified Inbox](docs/screenshots/unified-inbox.png)

![CRM & Leads](docs/screenshots/crm-leads.png)

![Sales Pipeline](docs/screenshots/sales-pipeline.png)

![Comments](docs/screenshots/comments.png)

![Ad Campaigns](docs/screenshots/ad-campaigns.png)

![Approval Center](docs/screenshots/approval-center.png)

![Analytics](docs/screenshots/analytics.png)

![Automation Workflows](docs/screenshots/automations.png)

> **Mock mode:** All seeded social, inbox and ads data is simulated, and the UI marks it with a *Simulated data* badge. To connect real accounts, create a free Meta app and set `META_MODE=live` (see `docs/meta-api-setup.md`).

## Quick start (Windows, macOS or Linux)

Requirements: Node.js 20.11+, and either PostgreSQL 16 or Docker Desktop. Optionally install [Ollama](https://ollama.com).

```bash
npm install
```

```bash
cp .env.example .env
```

Generate a token encryption key and paste it into `TOKEN_ENCRYPTION_KEY` in `.env`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

If you don't run PostgreSQL yourself, start it (and n8n) with Docker:

```bash
npm run docker:up
```

Create the tables and load the demo data, then start the app:

```bash
npm run setup
```

```bash
npm run dev
```

Open http://localhost:3000 and sign in as `owner@demo.local` with the password the seed printed (set `DEMO_PASSWORD` in `.env` before `npm run setup` to choose your own). The demo accounts `admin@`, `manager@`, `agent@` and `viewer@demo.local` use the same password, so you can try each role.

For a full walkthrough, including Windows specifics, see **[docs/setup.md](docs/setup.md)**.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Next.js dev server on :3000 |
| `npm run worker` | Background scheduler: publishes posts when they are due (keep it running next to the app) |
| `npm run worker:once` | One scheduler pass, then exit (for Windows Task Scheduler or cron) |
| `npm run build` / `npm start` | Production build and server |
| `npm run setup` | Generate the Prisma client, apply migrations, seed |
| `npm run db:migrate` | Create or apply a migration in development |
| `npm run db:deploy` | Apply migrations (production) |
| `npm run db:seed` / `db:seed:fresh` | Seed demo data / recreate only the demo organizations |
| `npm run db:studio` | Prisma Studio |
| `npm test` | Vitest: unit tests, DB-backed tests and the API route access check |
| `npm run typecheck` / `npm run lint` | Static checks |
| `npm run test:e2e` | Playwright end-to-end tests (needs `npm run build` and the demo data) |
| `npm run check:prod` | Production readiness check of `.env` and the database |
| `npm run db:backup` | Compressed PostgreSQL backup to `backups/` (keeps the newest 14) |
| `npm run docker:up` / `docker:down` | Local PostgreSQL and n8n (Ollama via `--profile ollama`, the app itself via `--profile app`, see `docs/deployment.md`) |

## Documentation

- [docs/setup.md](docs/setup.md): local setup, Ollama, n8n, troubleshooting
- [docs/architecture.md](docs/architecture.md): structure, data model, security model
- [docs/meta-api-setup.md](docs/meta-api-setup.md): Meta app, permissions, mock vs live mode
- [docs/deployment.md](docs/deployment.md): production builds, Docker, CI, backups and hosting options
- [docs/security.md](docs/security.md): each security requirement, how it is met and which test covers it

## Tech stack

Next.js 15 (App Router) · TypeScript · Tailwind CSS · shadcn/ui-style components (Radix) · Lucide · Recharts · PostgreSQL 16 · Prisma 6 · Ollama · n8n · Vitest · Docker Compose. Everything is free and open-source. No paid APIs are required.
