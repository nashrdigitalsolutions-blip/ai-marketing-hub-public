# Deployment

## Production build

```bash
npm ci
```

```bash
npm run db:generate
```

```bash
npm run db:deploy
```

```bash
npm run build
```

```bash
npm start
```

These steps generate the Prisma client, apply migrations (never `migrate reset` in production), build Next.js and serve it on :3000. Run the worker next to it (`npm run worker`) for scheduled publishing, approvals, reports and health checks.

Before exposing the app to anyone, run the readiness check. It reads `.env` and the database, never prints secrets, and exits with an error on any blocker:

```bash
npm run check:prod
```

Checklist (the check covers the items marked ✓):

- [ ] ✓ Set a strong, unique `TOKEN_ENCRYPTION_KEY`, `CRON_SECRET` and `AUTOMATION_API_KEY` (and `META_WEBHOOK_VERIFY_TOKEN` in live mode).
- [ ] ✓ Set `APP_URL` to the public HTTPS origin. It is used for the CSRF origin check.
- [ ] Serve over HTTPS. Session cookies are `Secure` in production builds.
- [ ] ✓ **Do not** run the demo seed. If you did, disable or delete the `@demo.local` users.
- [ ] ✓ Set `ALLOW_REGISTRATION=false` once your workspace exists.
- [ ] Back up PostgreSQL every night (see *Backups* below).
- [ ] Run the test suites after every upgrade: `npm test` and `npm run test:e2e`.

## Docker (app, worker and database together)

The `app` profile builds one image from the `Dockerfile` and runs it three ways: `migrate` (applies migrations, then exits), `app` (the web app on 127.0.0.1:3000) and `worker`. PostgreSQL and n8n come from the same compose file.

```bash
docker compose --env-file .env -f infrastructure/docker-compose.yml --profile app up -d --build
```

- Settings come from your `.env` at run time; nothing secret is baked into the image (`.dockerignore` excludes `.env`).
- Inside Docker the app uses the `postgres` service automatically. Ollama is reached at `host.docker.internal:11434` (native Ollama on Windows/macOS); set `OLLAMA_BASE_URL_DOCKER` to change it.
- Update: `git pull`, then the same command again. Migrations run before the new app starts.
- The image has a health check on `/api/v1/health`.

## Continuous integration (free)

`.github/workflows/ci.yml` runs on every push and pull request on GitHub Actions (free for public repositories, and within the free minutes for private ones): type checks, lint, unit and database tests against a throwaway PostgreSQL, the production build, and the Playwright end-to-end suite in mock mode. It uses no real secrets; a fresh test encryption key is generated per run. A failing run uploads the Playwright report.

## Backups

```bash
npm run db:backup
```

Writes a compressed `pg_dump` to `backups/aimh-YYYYMMDD-HHMMSS.dump` and keeps the newest 14 (`BACKUP_KEEP`, `BACKUP_DIR` to change). It needs the PostgreSQL client tools; on Windows, install the *Command Line Tools* from the PostgreSQL installer. Schedule it daily with Task Scheduler (*Program:* `npm`, *Arguments:* `run db:backup`, *Start in:* the project folder) or cron.

Restore into a new, empty database (one harmless "schema public already exists" warning is expected):

```bash
pg_restore --no-owner -d "postgresql://user:password@localhost:5432/new_database" backups/aimh-20261213-020000.dump
```

Backups contain customer data and encrypted Meta tokens: store them privately, and keep `TOKEN_ENCRYPTION_KEY` with them (without it the tokens can't be decrypted and accounts must be reconnected).

## Hosting options (zero or low budget)

| Option | Cost | 24/7 automation? | Notes |
|---|---|---|---|
| **Your own Windows PC** | Free | Only while the PC is on | Simplest. Run `npm start` (optionally as a service with NSSM or pm2), Docker Desktop for PostgreSQL and n8n, and native Ollama. Use Cloudflare Tunnel (free) for HTTPS webhooks. |
| Old laptop / mini-PC / Raspberry Pi 5 running Linux | Free (hardware you own) | Yes | Best zero-budget always-on option. Ollama needs 8 GB+ RAM for 3B models. |
| Oracle Cloud Always Free (ARM, up to 24 GB RAM) | Free tier | Usually | Can run everything, including small Ollama models. Free-tier capacity and terms can change. |
| Supabase Free (database only) | Free tier | n/a | Free projects **pause after a period of inactivity**. Not reliable for unattended automation. |
| Vercel / Netlify free tiers (web app only) | Free tier | **No** | Serverless functions can't run the long-running worker, Ollama or n8n. Scheduled posts can still go out if something calls `/api/v1/cron/publish` with `CRON_SECRET` (n8n, an external cron service, or Vercel Cron, whose free tier runs at most daily). Inbox webhooks are answered on the same request (`after()`), and the cron call sweeps anything left over. |

**Honest note:** free cloud tiers change and are not guaranteed for permanent 24/7 automation. For dependable scheduling, run the stack on a machine you control, or budget for a small VPS later. The app itself needs no paid services.

## Process management

- **Docker:** the `app` profile above (`restart: unless-stopped`).
- **pm2** (cross-platform): `npx pm2 start npm --name aimh -- start` and `npx pm2 start npm --name aimh-worker -- run worker`.
- **Windows service:** wrap `npm start` with [NSSM](https://nssm.cc), and `npm run worker` as a second service (or run `npm run worker:once` every few minutes from Task Scheduler).
- Docker services use `restart: unless-stopped` in `infrastructure/docker-compose.yml`.

## Scaling notes

- The rate limiter is in-memory, per instance. For multiple instances, back it with PostgreSQL or Redis; the interface is in `apps/web/src/lib/rate-limit.ts`.
- Prisma connection pooling: for Supabase, use the pooled connection for the app and the direct connection for migrations.

## Vercel + Supabase preview

The online preview runs the web app on Vercel and the database in its own schema on Supabase. The build applies migrations and seeds the demo data only when the `PREVIEW_DB_SETUP` environment variable is `true`; keep it `false` otherwise. Vercel can't run the worker, Ollama or n8n: call `/api/v1/cron/publish` with `CRON_SECRET` from an external scheduler for publishing, approvals and reports. This setup is for previews; it is not a dependable 24/7 host.
