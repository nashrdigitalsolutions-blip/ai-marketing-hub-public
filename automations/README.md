# n8n workflows

Ten importable workflows for **self-hosted n8n** (free). Each one calls the platform's REST API; the app does the actual work with all its safety rules (approvals, budget guard, 24-hour messaging window, grounded AI). No database credentials or Meta tokens appear in any file.

| File | Workflow | Schedule | Calls |
|---|---|---|---|
| `content-publishing.json` | Automated Content Creation & Scheduling | every 5 min | `POST /automation/workflows/content-publishing/run` |
| `inbox-automation.json` | Instagram & Facebook Inbox Automation | every 2 min | `POST /automation/workflows/inbox-automation/run` |
| `lead-generation.json` | AI Lead Qualification & CRM Updates | every 10 min | `POST /automation/workflows/lead-generation/run` |
| `comment-automation.json` | Facebook & Instagram Comment Automation | every 5 min | `POST /automation/workflows/comment-automation/run` |
| `ads-analytics.json` | Meta Ads Analytics & Recommendations | every 6 h | `POST /automation/workflows/ads-analytics/run` |
| `daily-report.json` | Daily Marketing Report | 08:00 daily | `…/daily-report/run`, then `GET /automation/reports/latest` → email (optional) |
| `approval-notifications.json` | Approval Notifications | every 15 min + digest 09:30 / 16:30 | `…/approval-notifications/run`, `GET /automation/approvals/pending` → email (optional) |
| `publishing-retry.json` | Failed Publishing Retry System | every 15 min | `POST /automation/workflows/publishing-retry/run` |
| `account-health.json` | Account Health Monitoring | hourly | `POST /automation/workflows/account-health/run` → email alerts (optional) |
| `lead-follow-up.json` | Lead Follow-up Task Creation | hourly | `POST /automation/workflows/lead-follow-up/run` |

The real-time path does not depend on n8n: Meta webhooks go straight to the app (`/api/v1/meta/webhook`), and `npm run worker` (or the cron endpoint) runs the same jobs. n8n is a convenient, visual scheduler on top, and the place to add your own steps (email, Slack, Google Sheets…).

## 1. Create the API key

In the project's `.env` set a long random value (at least 24 characters):

```
AUTOMATION_API_KEY=<paste a long random string>
```

For example `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Restart the app (`npm run dev` / `npm start`).

The key only lets callers run the ten workflows and read report and approval summaries. It cannot read conversations, customer contact details, tokens or users.

## 2. Start n8n

```
docker compose --env-file .env -f infrastructure/docker-compose.yml up -d n8n
```

`--env-file .env` passes **only** `AUTOMATION_API_KEY` into the container (as `AIMH_API_KEY`). The container also gets `AIMH_API_BASE_URL` (default `http://host.docker.internal:3000/api/v1`, i.e. the app running on your Windows machine). For a deployed app, set `AIMH_API_BASE_URL=https://your-app/api/v1` in `.env` before starting n8n.

Without Docker: `npx n8n` also works; set the two variables in the same terminal first (PowerShell: `$env:AIMH_API_KEY="…"; $env:AIMH_API_BASE_URL="http://localhost:3000/api/v1"; $env:N8N_BLOCK_ENV_ACCESS_IN_NODE="false"; npx n8n`).

Open http://localhost:5678 and create the owner account.

## 3. Import

For each file: **Workflows → Add workflow → ⋯ → Import from File…** and pick the file from this folder (inside the container they are also mounted read-only at `/workflows`). Or import all at once:

```
docker compose -f infrastructure/docker-compose.yml exec n8n n8n import:workflow --separate --input=/workflows
```

Then open each workflow, click **Execute workflow** once to test it, and switch it to **Active**.

## 4. Optional: email

The report, approval digest and account alert workflows include an **Email** node that is disabled. To use it, add an SMTP credential in n8n (any free SMTP account), enable the node and choose the credential. Recipients come from `AIMH_NOTIFY_TO` / `AIMH_NOTIFY_FROM` if you pass them to the container, or edit the node. After sending, the workflow reports back to the app (`POST /automation/logs`), so the delivery shows in **Automations → Run history**.

## How runs are recorded

- Each call runs the workflow for every workspace where it is turned **on** in the app (Automations page). Turned-off workspaces are skipped.
- Runs that did something, every failure and every manual run are written to `automation_logs`; quiet ticks only update "last run".
- If any workspace fails, the n8n execution is marked failed (Stop and Error node), so n8n's own error workflow or alerts can pick it up.

## Limits (zero budget)

Free cloud hosting cannot promise 24/7 automation. Keep n8n (or `npm run worker`) running on a computer that stays on, or call the cron endpoint from Windows Task Scheduler. On Vercel Hobby, cron jobs run at most once a day.
