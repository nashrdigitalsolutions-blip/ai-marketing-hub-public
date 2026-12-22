# Architecture

## Repository layout

```
social-ai-platform/
├─ apps/
│  ├─ worker/                 background scheduler: publishes due posts (npm run worker)
│  └─ web/                    Next.js 15 app: UI (App Router) + REST API (route handlers)
│     └─ src/
│        ├─ app/(auth)/       login, register
│        ├─ app/(app)/        authenticated pages (dashboard, settings, modules)
│        ├─ app/api/v1/       REST API
│        ├─ components/       UI primitives (shadcn/ui style), layout, dashboard charts
│        ├─ lib/              auth/session, API wrapper, RBAC guards, rate limit, audit, data access
│        ├─ lib/services/     tenant-scoped business logic (brands, products, knowledge, social accounts, Meta OAuth state, posts, AI content)
│        └─ middleware.ts     cheap cookie check for page routing
├─ packages/
│  ├─ database/               Prisma schema, migrations, seed, shared Prisma client
│  ├─ shared/                 RBAC, Zod validation, formatting; /server: crypto + password hashing
│  ├─ ai/                     AI provider abstraction (Ollama, Mock), prompt-injection defences, content prompts + claim checker
│  ├─ meta/                   Meta Graph API client (OAuth, tokens, Pages + Instagram, debug_token, publishing) and Mock Social API
│  └─ publisher/              scheduler core shared by the worker, the cron endpoint and "Publish now"
├─ automations/               n8n workflow JSON (Phase 7)
├─ infrastructure/            docker-compose.yml (PostgreSQL, n8n, optional Ollama)
├─ tests/                     cross-package integration tests (tenant isolation, Phase 2 services)
└─ docs/
```

### Packages added in later phases

The structure is created as modules are built, so nothing ships as an empty placeholder:

| Path | Phase | Purpose |
|---|---|---|
| `packages/inbox` | 4 | ✅ Inbox engine: ingest, AI agent run, send with retries, pending sweep |
| `packages/crm` | 5 | ✅ Lead capture from messages, explainable scoring, pipeline rules, follow-up tasks, notifications, CSV |
| `packages/analytics` | 6 | ✅ Ads engine: insight sync, rules-based campaign analysis, budget guard, approved changes and launches |
| `packages/analytics` | 7 | ✅ Report engine (daily/weekly/monthly, rules + grounded AI summary), approval sweeper (expiry + notifications), account health monitor |

**Backend choice.** The prompt allowed "Next.js server-side API or NestJS". The REST API lives in Next.js route handlers (`apps/web/src/app/api/v1`), so there is no separate `apps/api`. This keeps one process to run on Windows, with one auth implementation and no CORS. Route handlers only call into `packages/*`, so they can move to a standalone API service later without rewriting business logic.

## Request flow

```
Browser ──cookie──▶ middleware.ts (cookie present? else → /login)
                     │
                     ▼
          Server component / Route handler
                     │  getSession(): sha256(cookie) → sessions table → user + org
                     │  apiHandler(): origin check → rate limit → RBAC permission → Zod body
                     ▼
          Data access (always WHERE organization_id = session.user.organizationId)
                     ▼
                 PostgreSQL (RLS enabled)
```

## Data model (27 tables)

| Area | Tables |
|---|---|
| Tenancy and identity | `organizations`, `users`, `sessions` |
| Brands | `brands`, `brand_knowledge`, `ai_agent_settings` |
| Social | `social_accounts` (encrypted tokens, token status, `is_mock`) |
| Catalogue | `products`, `product_inventory` |
| Content | `posts`, `post_publications` (one row per post × account) |
| Inbox | `customers`, `conversations`, `messages` |
| CRM | `leads` (score breakdown, signals), `lead_activities` (timeline), `tasks` (follow-ups), `sales_opportunities` |
| Notifications | `notifications` (per user) |
| Ads | `ad_accounts` (encrypted token, unique per org + `act_` id), `campaigns` (with `budget_limit`, analysis, health score, ad copy), `ad_metrics` (daily, unique per campaign/date) |
| Reports | `marketing_reports` (unique per org + scope + period + period start; `simulated`, `generated_by` rules/ai) |
| Governance | `approvals` (`edited_at`, `notified_at`), `automation_workflows`, `automation_logs`, `audit_logs` |

Key constraints:

- Every tenant-owned table has `organization_id` with a foreign key (`ON DELETE CASCADE`) and an index.
- **Duplicate-publish protection:** `post_publications` is unique on `(post_id, social_account_id)` and has a unique `idempotency_key`.
- **Idempotent webhooks:** `messages.external_message_id` is unique. Conversations are unique per `(social_account_id, external_thread_id)`.
- **No cross-brand mixing:** customers are unique per `(brand_id, platform, external_id)`, and agent settings per `(brand_id, agent_type)`.
- Money is stored as `DECIMAL(12,2)`, never as floats.
- Simulated data carries `is_mock = true` and is labelled in the UI.

## Security model

| Control | Implementation |
|---|---|
| Authentication | bcrypt (cost 12) passwords. 256-bit random session tokens, stored only as SHA-256 hashes. `httpOnly`, `SameSite=Lax`, `Secure` (in production) cookie. Revocable server-side sessions. |
| Brute force | Per-IP and per-email login rate limits. 15-minute lockout after 5 failures. Constant-time response for unknown emails. |
| Authorization (RBAC) | 5 roles × 25 explicit permissions (`packages/shared/src/rbac.ts`). Every route declares its permission. Users can only assign or manage roles below their own, and never OWNER. Role changes revoke the target's sessions. |
| Tenant isolation | Organization ID comes from the session, never from the request. Brand/account selections are re-validated against the tenant on every request. Cross-tenant IDs return 404. Covered by `tests/tenant-isolation.test.ts`. |
| Row Level Security | Enabled on all 27 tables. Tenant policy keyed on `app.current_org_id`. Supabase `anon`/`authenticated` are denied by default. |
| CSRF | SameSite cookies plus an Origin check on all mutating API requests. |
| Input validation | Zod schemas on every request body. 256 KB body cap (checked from `Content-Length` before reading). JSON parse errors return 400. |
| Rate limiting | Per-user API limit (default 120/min). Stricter limits on auth endpoints. |
| Secrets | Meta tokens are AES-256-GCM encrypted at rest (`TOKEN_ENCRYPTION_KEY`) and never sent to the browser or stored in localStorage. Server-only modules are guarded with `server-only`. |
| Webhooks | `GET /meta/webhooks` answers Meta's handshake only with the right verify token. `POST` verifies `X-Hub-Signature-256` against the raw body (constant-time compare) before parsing. Deliveries are deduplicated by message ID. |
| Meta OAuth | The `state` and the flow's context (user, organization, brand) live in a 10-minute, httpOnly, AES-GCM encrypted cookie. The callback rejects a missing, expired, tampered or mismatched state, or a different user. Every Graph call with a user token carries `appsecret_proof`. |
| AI safety | Untrusted text is sanitised and wrapped in delimited data blocks. There is an injection-pattern detector and grounding rules (no invented prices, stock, discounts or policies). |
| HTTP headers | Content-Security-Policy (`frame-ancestors 'none'`, `object-src 'none'`, scripts and connections only from the app's origin), HSTS in production, `X-Frame-Options: DENY`, `nosniff`, strict referrer policy, `Cross-Origin-Opener-Policy`, `Cache-Control: no-store` on all API responses. No `X-Powered-By`. |
| Automated checks | `tests/security-routes.test.ts` fails if any API route lacks an explicit permission or public-route check; `e2e/api-security.spec.ts` tests 401/403/404, CSRF, body limits, headers and machine secrets against the running app. See `docs/security.md`. |
| Audit | Logins, failures, lockouts, password changes, user and role changes, workspace changes, brand and knowledge changes, product price and stock changes (with before/after values), and account connections, reconnections, disconnections and failed health checks are written to `audit_logs`. |
| Headers | `X-Frame-Options: DENY`, `nosniff`, a strict referrer policy and a permissions policy. `X-Powered-By` is removed. |

## REST API

All endpoints live under `/api/v1`. They are JSON and cookie-authenticated unless marked public. Errors have the shape `{ "error": { "code", "message", "details?" } }`.

| Method | Path | Permission | Purpose |
|---|---|---|---|
| POST | `/auth/register` | public | Create an organization and its owner |
| POST | `/auth/login` | public | Sign in |
| POST | `/auth/logout` | any | Sign out |
| GET | `/auth/me` | any | User, permissions, brands and accounts |
| POST | `/auth/password` | any | Change password (revokes other sessions) |
| GET/DELETE | `/sessions`, `/sessions/:id` | any | List or revoke own sessions |
| POST | `/context` | any | Select the active brand or account |
| GET | `/dashboard?brandId&accountId&days` | `dashboard:read` | Dashboard metrics |
| GET/POST | `/users` | `users:read` / `users:manage` | Team list or create |
| PATCH/DELETE | `/users/:id` | `users:manage` | Change role or status / disable |
| GET/PATCH | `/organization` | `settings:read` / `settings:write` | Workspace settings |
| GET | `/audit-logs` | `audit:read` | Audit trail |
| GET | `/health` | public (detailed when signed in) | DB, AI, Meta, encryption status |
| GET/POST | `/brands?includeArchived=1` | `brand:read` / `brand:write` | List brands with counts / create (adds default AI agent settings that require approval) |
| GET/PATCH | `/brands/:id` | `brand:read` / `brand:write` | Brand profile, policies, colours; `isActive:false` archives (never the last active brand) |
| GET/POST | `/brands/:id/products` | `brand:read` / `brand:write` | Products with price and stock (SKU unique per brand, case-insensitive) |
| PATCH/DELETE | `/products/:id` | `brand:write` | Edit price, stock and details / archive |
| GET/POST | `/brands/:id/knowledge` | `brand:read` / `brand:write` | FAQs, policies, voice guides |
| PATCH/DELETE | `/knowledge/:id` | `brand:write` | Edit / delete a knowledge entry |
| GET | `/brands/:id/grounding` | `brand:read` | The exact brand-only context given to AI agents |
| GET | `/social-accounts?brandId` | `social:read` | Accounts with connection and token status (tokens never included) |
| PATCH | `/social-accounts/:id` | `content:publish` | `{ publishEnabled }`: include in the default publishing selection |
| DELETE | `/social-accounts/:id` | `social:connect` | Disconnect: deletes the stored token, keeps history |
| POST | `/social-accounts/:id/check` | `social:read` | Re-validate the token (mock expiry or Meta `debug_token`) |
| POST | `/social-accounts/check-all?brandId` | `social:read` | Check every connected account (for account-health automations) |
| POST | `/meta/connect` | `social:connect` | `{ brandId, accountId? }`. Mock: connects simulated accounts. Live: returns Meta's consent-dialog URL |
| GET | `/meta/oauth/callback` | `social:connect` | OAuth redirect target; always redirects back to `/accounts` |
| GET/POST | `/meta/webhooks` | public, signature-verified | Meta webhook handshake and event delivery |
| POST | `/content/generate` | `content:write` | Grounded AI generation (20/min). Returns content, warnings and whether it is simulated. Saves nothing |
| GET/POST | `/posts?brandId&status&from&to&q` | `content:read` / `content:write` | List (calendar range ≤ 62 days) / save a draft |
| POST | `/posts/drafts` | `content:write` | Add a generated content calendar as dated drafts |
| GET/PATCH/DELETE | `/posts/:id` | `content:read` / `content:write` | Read / edit (editing approved or scheduled content sends it back to draft) / delete (not once live) |
| POST | `/posts/:id/duplicate` | `content:write` | Copy content into a new draft |
| POST | `/posts/:id/submit` | `content:write` | Request approval (creates a `CONTENT_PUBLISH` approval) |
| POST | `/posts/:id/approve`, `/reject` | `approval:decide` | Decide; the decision and note are stored on the approval |
| POST | `/posts/:id/schedule` | `content:publish` | `{ scheduledAt, accountIds, recurrence? }`. Approved content only |
| POST | `/posts/:id/reschedule` | `content:write` (+ `content:publish` if scheduled) | Drag-and-drop move |
| POST | `/posts/:id/unschedule` | `content:publish` | Cancel what hasn't been published; back to approved |
| POST | `/posts/:id/publish` | `content:publish` | Publish now to `accountIds` |
| POST | `/posts/:id/retry` | `content:publish` | Re-queue failed publications and publish them now |
| GET/POST | `/cron/publish` | `Authorization: Bearer $CRON_SECRET` | One scheduler pass (same as `npm run worker:once`); also sweeps unprocessed inbox messages, due follow-ups and ad insights older than 6 h |
| GET | `/inbox/conversations?view&brandId&accountId&channel&q&cursor` | `inbox:read` | Conversation list with view counts |
| GET/PATCH | `/inbox/conversations/:id` | `inbox:read` / `inbox:reply` | Thread, approvals, messaging window / mode (AI·HUMAN), status, assignee, priority |
| POST | `/inbox/conversations/:id/read` | `inbox:read` | Mark read |
| POST | `/inbox/conversations/:id/reply` | `inbox:reply` | Human reply (`409` when the messaging window is closed); `fromDraftId` replaces an AI draft |
| POST | `/inbox/conversations/:id/suggest` | `inbox:reply` | Ask the AI for a suggestion (nothing is sent) |
| POST | `/inbox/messages/:id/approve`, `/reject`, `/retry` | `inbox:reply` | Approve (optionally edited) and send / reject an AI draft / retry a failed send |
| PATCH | `/inbox/customers/:id` | `inbox:reply` | Customer notes, tags, contact details, consent |
| POST | `/inbox/simulate` | `inbox:reply` | Simulated incoming message (mock accounts or `META_MODE=mock` only) |
| GET | `/agents` | `inbox:read` | Agent settings per brand, AI health, activity |
| PATCH | `/agents/:id` | `settings:write` | Enable, auto-execute, threshold, engine, model, temperature, guidance |
| GET/POST | `/leads?q&status&category&source&assignee&followUp&scope&brandId&accountId&sort&page` | `crm:read` / `crm:write` | Lead list with summary (contact details masked without `crm:write`) / create |
| GET/PATCH | `/leads/:id` | `crm:read` / `crm:write` | Detail with score breakdown, tasks, deals, timeline / edit, status (`LOST` needs `lostReason`), assign |
| DELETE | `/leads/:id` | `crm:manage` | Delete a lead |
| POST | `/leads/:id/notes`, `/leads/:id/rescore` | `crm:write` | Add a timeline note / recompute the score |
| GET | `/leads/export?<list filters>` | `crm:manage` | CSV download (max 5,000 rows, 10/min, audited) |
| GET/POST | `/tasks?view&brandId&leadId` | `crm:read` / `crm:write` | Follow-up tasks (mine, overdue, today, upcoming, done, all) with counts / create |
| PATCH/DELETE | `/tasks/:id` | `crm:write` | Complete, reopen, reschedule, reassign / delete |
| GET/POST | `/opportunities?brandId&ownerId&q` | `crm:read` / `crm:write` | Pipeline board and KPIs / create a deal (value defaults to price × quantity) |
| PATCH/DELETE | `/opportunities/:id` | `crm:write` | Move stage (syncs the lead), edit value, probability, owner, close date, checkout link / delete |
| GET | `/comments?view&brandId&accountId&q&page` | `inbox:read` | Comments with how the agent handled them (views: all, needs_reply, buyers, questions, complaints, spam, hidden) and a 30-day summary |
| POST | `/comments/:id/hide` | `inbox:reply` | `{ hidden }`: hide/unhide through Meta's moderation API (audited) |
| POST | `/comments/:id/private-reply` | `inbox:reply` | One private reply per comment, within 7 days, respecting consent (30/min, audited without the text) |
| POST | `/comments/:id/private-reply/suggest` | `inbox:reply` | Grounded draft for a private reply (nothing is sent) |
| GET | `/ads?days&brandId&adAccountId` | `ads:read` | KPIs with period change, daily trend, campaigns, ad accounts, spend-limit usage |
| GET | `/ads/accounts?brandId` | `ads:read` | Connected ad accounts (tokens never included) |
| POST | `/ads/accounts/connect` | `ads:manage` | `{ brandId }`. Mock: simulated account + sample campaigns. Live: Meta consent URL with ads scopes (callback shared with `/meta/oauth/callback`) |
| POST | `/ads/accounts/:id/sync` | `ads:manage` | Pull campaigns and daily insights, re-run the analysis |
| DELETE | `/ads/accounts/:id` | `ads:manage` | Disconnect: deletes the token, expires open requests, keeps history |
| POST | `/ads/campaigns` | `ads:manage` | Create a local draft (daily budget ≤ budget limit) |
| GET/PATCH/DELETE | `/ads/campaigns/:id` | `ads:read` / `ads:manage` | Detail with daily metrics, analysis, approvals / edit (cut or pause: applied; raise or resume: approval request; `budgetLimit` needs `approval:decide_financial`) / delete a draft |
| POST | `/ads/campaigns/:id/actions` | `ads:manage` | `{ type: INCREASE_BUDGET·DECREASE_BUDGET·PAUSE·RESUME·LAUNCH }`: act on a recommendation or request a launch |
| POST | `/ads/campaigns/:id/analyze` | `ads:manage` | Re-run the rules-based analysis |
| PUT | `/ads/campaigns/:id/copy` | `ads:manage` | Save the chosen ad copy on the campaign |
| POST | `/ads/copy` | `ads:manage` | Grounded ad copy variants + creative ideas (20/min), claim-checked; optionally saved on a campaign |
| GET | `/ads/approvals?status=all` | `ads:read` | Ad-spend approval requests |
| POST | `/ads/approvals/:id` | `approval:decide_financial` | `{ decision, note? }`. Approving executes on Meta (budget guard re-checked); records EXECUTED or FAILED |
| GET | `/approvals?status&type&risk&q&page` | `approval:read` | Approval Center list with counts per type and status |
| GET/PATCH | `/approvals/:id` | `approval:read` / decide permission for the type | Detail with preview and `canEdit` / edit before deciding (`caption`, `reply`, `proposedDailyBudget`, `summary`) |
| POST | `/approvals/:id/decide` | `approval:decide` (`approval:decide_financial` for ads, budgets, sales offers) | `{ decision, note? }`. Dispatches to the post, reply or ad flow; offers and customer actions become a task |
| POST | `/approvals/bulk` | `approval:decide` | `{ ids, decision }`. Bulk approve refuses financial and high-risk requests |
| GET | `/analytics?days=1·7·30·90&brandId&socialAccountId` | `analytics:read` | KPIs, trends, account comparison, top posts, content types, campaigns |
| GET/POST | `/reports?period` | `analytics:read` / `automation:manage` | List reports / `{ period, brandId? }` generate or regenerate |
| GET | `/reports/:id` | `analytics:read` | One report |
| GET | `/automations` | `automation:read` | The ten workflows with status and last run |
| PATCH | `/automations/:key` | `automation:manage` | `{ isActive }` |
| POST | `/automations/:key/run` | `automation:manage` | Run now (409 if the workflow is off) |
| GET | `/automations/logs?key&status&cursor` | `automation:read` | Run history |
| POST | `/automation/workflows/:key/run` | `AUTOMATION_API_KEY` | n8n: run a workflow for every workspace (skipped where turned off) |
| POST | `/automation/logs` | `AUTOMATION_API_KEY` | n8n: record an external step |
| GET | `/automation/reports/latest` | `AUTOMATION_API_KEY` | n8n: latest daily report per workspace (for email) |
| GET | `/automation/approvals/pending` | `AUTOMATION_API_KEY` | n8n: pending approval counts (no customer data) |
| GET | `/notifications` | any | Your latest notifications and unread count |
| POST | `/notifications/read` | any | `{ ids }` or `{ all: true }` |

## Content lifecycle and publishing

```
DRAFT ─submit─▶ PENDING_APPROVAL ─approve─▶ APPROVED ─schedule─▶ SCHEDULED ─worker─▶ PUBLISHING ─▶ PUBLISHED
  ▲                    │ reject                  ▲ unschedule        │                         └──▶ FAILED ─retry─▶ SCHEDULED
  └──── edit content ──┴─────────────────────────┴───────────────────┘
```

- Only **approved** content can be scheduled or published. Managers (`approval:decide`) can approve directly; agents submit for approval. Every decision is recorded in `approvals`.
- Changing the content of an approved, scheduled or failed post sends it back to **draft**, cancels its pending publications and expires the open approval request.
- A schedule creates one `post_publications` row per account (`@@unique([postId, socialAccountId])`, `idempotency_key = postId:accountId`). Rescheduling reuses the rows; accounts that already have the post live are skipped.
- **Recurring** schedules create one post per occurrence (same approved content, same `recurrence_group_id`), keeping the same local posting time across DST.
- The **publisher** (`packages/publisher`) finds due rows, then claims each with an atomic compare-and-set (`UPDATE … WHERE status = 'PENDING'`). Any number of workers can run; a row is processed once.
- Temporary Meta errors (5xx, rate limits) retry after 1, 5 and 15 minutes (4 attempts). Content errors fail immediately; token errors fail and mark the account *Reconnect needed*.
- A write that timed out may have succeeded on Meta, so it is **never re-sent automatically**: it fails with "check the account before retrying". Rows left in `PUBLISHING` by a crashed worker for 10 minutes are handled the same way. Instagram media containers are stored and reused on retry.
- Every attempt is logged in `automation_logs` under the *content-publishing* workflow.

## Inbox and support agent

```
Meta webhook ──verify signature──▶ parse (DM · comment) ──▶ ingest (dedupe on external message id)
      │                                                            │
      └── 200 immediately; agent runs in after() ◀─────────────────┘  worker / cron sweep is the fallback
                                    │
classify (intent, language, sentiment, flags) ─▶ draft from brand knowledge ─▶ decideSupportAction
   ├─ HUMAN mode / agent off ─▶ nothing
   ├─ spam ─▶ ignored, resolved
   ├─ complaint · refund · order status · low confidence ─▶ ESCALATED, HUMAN mode, draft kept as suggestion
   ├─ routine, confidence ≥ threshold, auto on, window open, consent ok ─▶ send
   └─ otherwise ─▶ PENDING_APPROVAL message + AI_REPLY approval
```

- Each inbound message is processed once: an atomic claim on `messages.processed_at`. When a customer sends several messages quickly, only the newest is answered, and AI drafts that are now stale are discarded (their approvals expire).
- Sends are claimed atomically on `send_attempts`. Temporary errors retry in-call; token errors mark the account *Reconnect needed*; a timed-out send is not retried automatically.
- Messaging windows: 24 h after the customer's last message for AI and standard replies, 7 days for human agents (`HUMAN_AGENT` tag). Comments have no window. An approved draft that was edited counts as a human reply.
- Every run is logged in `automation_logs` under the *inbox-automation* workflow (`support.auto_send`, `needs_approval`, `escalate`, `ignore`).

## CRM, lead agent and pipeline

```
inbound message ─▶ classify ─▶ support agent (reply / approval / escalate)
                         └──▶ CrmEngine.captureFromMessage (any mode, skipped for spam)
                                 ├─ open lead for this customer + brand? ─▶ update signals, contact details (only if empty), rescore
                                 ├─ buying intent (buy · price · stock · delivery · product question)? ─▶ create lead (NEW)
                                 └─ became HOT ─▶ follow-up task + notification; auto-qualify (NEW/CONTACTED → QUALIFIED) if the
                                                  lead agent's *Auto-qualify* is on and the signal is strong
brand reply sent ─▶ NEW lead → CONTACTED
worker / cron ─▶ processFollowUps: due follow-up dates → tasks (+ notification); open leads not scored for 24 h → rescore
```

- **Scoring** (`packages/crm/src/scoring.ts`) is deterministic and explainable: each signal adds or removes points (wants to buy +30, price +12, stock +10, urgency today +15, phone +10, open deal +15, inactivity −5 to −25, …). The listed points always add up to the score (clamped 0–100). Won = 100, lost = 0.
- **Privacy:** contact details come only from what the customer wrote; the AI never overwrites a value a person entered. Budget is saved only if volunteered. Viewers see masked phone numbers and emails. Audit entries list changed *field names*, never contact values. CSV cells starting with `= + - @` are neutralised.
- **Pipeline rules** (`pipeline.ts`): stage probabilities Discovery 10 %, Proposal 40 %, Negotiation 65 %, Won 100 %, Lost 0 %. An open deal moves the lead to *Proposal*; a won deal wins the lead; a lost deal loses the lead only when it has no other open deals.
- Runs are logged under the *lead-generation* and *lead-follow-up* workflows. Pausing the *lead-follow-up* workflow (`is_active = false`) stops automatic follow-up tasks for that workspace.

## Comment agent

```
comment webhook ─▶ ingest (dedupe) ─▶ classify ─▶ COMMENT agent settings (falls back to SUPPORT)
   ├─ question / buyer ─▶ public reply from brand knowledge (auto-send above threshold, else approval) + lead capture
   ├─ complaint / refund ─▶ escalate to a person (draft kept as a suggestion)
   └─ spam ─▶ auto mode on: hide via POST /{comment} (is_hidden / hide) · auto mode off: flagged for review
person ─▶ hide / unhide · one private reply (POST /{page}/messages, recipient.comment_id)
```

- Private replies are claimed atomically on `messages.private_reply_at`, so a comment can never get two. They are refused after 7 days or when consent is withdrawn/denied, and are only ever sent by a person.
- Runs are logged under the *comment-automation* workflow (`comment.<action>[.hidden|.flagged]`).

## Ads agent and spend approvals

```
worker / cron / Sync ─▶ AdsEngine.syncAccount: import campaigns (live) ─▶ daily insights ─▶ ad_metrics upsert ─▶ analyze
analysis (rules) ─▶ findings + recommendations (INCREASE/DECREASE_BUDGET, PAUSE, RESUME, REFRESH_CREATIVE, KEEP) + health score
cut / pause (ads:manage) ─────────────────────────────▶ Meta ─▶ DB (only after Meta confirmed)
raise / resume / launch ─▶ BUDGET_CHANGE / AD_CAMPAIGN approval ─▶ owner/admin approves ─▶ budget guard ─▶ Meta ─▶ DB ─▶ EXECUTED
                                                                                      └─ guard or Meta fails ─▶ FAILED (nothing changed)
```

- **Budget guard** (`packages/analytics/src/budget.ts`): a daily budget may not exceed the campaign's `budget_limit`, and the sum of active daily budgets may not exceed the workspace's `ad_spend_daily_limit`. It runs when a change is requested and again at execution.
- Recommended increases are +20 % capped by the guard; one open request per campaign; requests expire after 7 days.
- Live launches create the campaign **PAUSED** on Meta (ad sets and ads are added in Ads Manager). The simulator creates and activates it, labelled simulated.
- Runs are logged under the *ads-analytics* workflow; pausing it stops scheduled syncs.

## Approval Center, reports and automations

```
agents / people ─▶ approvals (PENDING) ─▶ sweeper: notify approvers (notified_at) ─▶ edit? ─▶ approve ─▶ post / reply / ad flow / task ─▶ EXECUTED·FAILED
                                         └─ expires_at passed ─▶ EXPIRED, held post/reply/launch back to draft, requester notified
worker / n8n ─▶ ReportEngine.generateDue ─▶ rules findings ─▶ (Ollama) narrative ─▶ numbers checked against facts ─▶ marketing_reports
```

- **Who decides:** `approval:decide` (manager+) for content, replies and customer actions; `approval:decide_financial` (owner/admin) for ad campaigns, budget changes and sales offers. Bulk approval is limited to low-risk, non-financial requests.
- **Reports** cover complete days in the workspace timezone. The AI narrative is kept only when every number in it appears in the facts and the data is not simulated; otherwise the rules text is used and a notice says why.
- **Automation API:** n8n authenticates with `AUTOMATION_API_KEY` (≥ 24 characters, constant-time compare). It can only trigger the same runs the worker does; it never approves, never sees tokens and gets no database access. Inactive workflows are skipped.
- **Worker housekeeping:** approvals every pass, publishing retry every 15 min (one extra attempt for temporary failures only), reports every 10 min, account health hourly; `--once` runs them all.

## AI layer

`packages/ai` exposes `createAiProvider()`, which returns an `AiProvider` (`chat`, `listModels`, `health`).

- **OllamaProvider** calls `POST /api/chat` with JSON mode, a timeout and abort support. The model can be overridden per call, which is how model switching from settings will work.
- **MockProvider** returns deterministic output flagged `simulated: true`.

**Content generation** (`packages/ai/src/content.ts`): `buildContentMessages` puts the rules in the system prompt and wraps the team's notes, audience and the brand knowledge in untrusted-data blocks; the model must answer in JSON. `parseContentOutput` normalizes the result (hashtags, slides, scripts, calendars) and falls back to plain text. `checkContentClaims` flags prices not written as prices in the knowledge, percentages, *only N left*, delivery times and words like discount, free delivery, COD, refund or warranty when the knowledge doesn't contain them. `simulateContent` is the deterministic mock (used with `AI_PROVIDER=mock` or when Ollama is unreachable); it only uses brand and product names, so it can't invent facts. The model and temperature come from the brand's *Content* agent settings.

Agents are built on this interface. They load only the selected brand's `brand_knowledge`, `products` and `product_inventory`, and they write proposals to `approvals` whenever the action is financial, uncertain (below the confidence threshold) or sensitive (complaints, refunds).
