# Security

How each security requirement is met, and how it is tested. For the design itself see the *Security model* section of `docs/architecture.md`.

## Requirements and where they are tested

| Requirement | How | Tested by |
|---|---|---|
| Authentication | Server-side sessions (256-bit tokens stored as SHA-256 hashes), bcrypt passwords, `httpOnly` + `SameSite=Lax` cookie, `Secure` in production | `e2e/auth.spec.ts` (redirects, wrong password, logout revokes the session, cookie flags) |
| Role-based access control | 5 roles × explicit permissions; every API route declares one | `tests/security-routes.test.ts` (no route without a decision, no unknown permissions), `e2e/api-security.spec.ts` (viewer/agent/manager refused by the server), phase tests |
| Tenant isolation | Organization comes from the session only; cross-tenant IDs return 404; RLS on every table | `tests/tenant-isolation.test.ts`, `e2e/api-security.spec.ts` (rival workspace can't read or edit the demo workspace) |
| Input validation | Zod schemas on every body; 256 KB body cap | `e2e/api-security.spec.ts` (422 on invalid input, 400 on oversized body) |
| API rate limiting | Per-user API limit, per-IP and per-email login limits, account lockout | phase tests; limits configurable in `.env` |
| Secure token storage | AES-256-GCM with `TOKEN_ENCRYPTION_KEY`; never sent to the browser | `tests/security-routes.test.ts` (no client component reads env, storage or server crypto), crypto unit tests |
| Webhook signature verification | `X-Hub-Signature-256` HMAC over the raw body, constant-time compare | `e2e/api-security.spec.ts` (forged → 401, signed → 200), inbox tests |
| Idempotency | Unique message IDs, one publication row per post × account, atomic claims | Phase 3–4 tests; `e2e/flows.spec.ts` (publishing twice is refused) |
| Retry logic | Publisher backoff (1/5/15 min), one extra retry for temporary failures, inbox send retries | `tests/phase3-*`, `tests/phase7-*` |
| Error logging | Unexpected API errors are logged server-side with method, path and duration; users see a generic message | — |
| Audit logging | Logins, role changes, approvals, budget changes, exports, connections… in `audit_logs` | phase tests |
| Token expiration handling | Token status computed from expiry; hourly account-health workflow warns before expiry | `tests/phase7-*` |
| Account disconnection | Deletes the stored token, expires open requests, keeps history | `tests/phase2-*`, `tests/phase6-*` |
| AI prompt-injection protection | Untrusted text sanitised and fenced as data; injection detector; grounding rules; numbers in AI reports must exist in the data | `packages/ai` tests, `packages/analytics/src/report.test.ts` |
| Spending limits | Budget guard on the campaign limit and the workspace daily limit, checked at request and at execution | `tests/phase6-*` |
| Human approval policies | Financial requests need owner/admin; bulk approval only for low-risk items; workflows never approve | `tests/phase7-*`, `e2e/api-security.spec.ts`, `e2e/flows.spec.ts` |
| No secrets in the frontend | Server-only modules guarded with `server-only`; no `NEXT_PUBLIC_` secrets; no `localStorage` | `tests/security-routes.test.ts` |
| Security headers | CSP, HSTS (production), frame denial, nosniff, referrer policy, `no-store` on APIs | `e2e/api-security.spec.ts`, and every page is loaded with CSP on in `e2e/pages.spec.ts` |

## Before going public

Run the readiness check. It reads `.env`, never prints secret values and exits with an error on any blocker:

```bash
npm run check:prod
```

It fails on: a missing or placeholder `TOKEN_ENCRYPTION_KEY`, a public `APP_URL` without HTTPS, placeholder or short `CRON_SECRET` / `AUTOMATION_API_KEY`, `SHOW_DEMO_LOGINS=true`, missing Meta settings in live mode, and active `@demo.local` users in the database. It warns about open registration, default database credentials and mock modes.

## Dependency audit

`npm audit --omit=dev` (December 2026) reports advisories that have no fix within the current major versions:

| Package | Where it runs | Assessment |
|---|---|---|
| `prisma`, `@prisma/config` (via `effect`, `deepmerge-ts`) | CLI at build/migrate time | Not reachable from requests. Fixed in Prisma 7 (major upgrade, planned separately). |
| `postcss` inside `next` | Build-time CSS processing of our own stylesheets | No user-supplied CSS is processed. Fixed in Next 16 (major upgrade). |
| `zod` 3.x (memory exhaustion on oversized constrained collections) | Request validation | Mitigated: bodies over 256 KB are rejected before parsing and every array in the schemas has a `.max()`. Fixed in Zod 4 (major upgrade). |

`sharp` was updated to a fixed version. Re-run `npm audit` after upgrades; major upgrades go through the full test suite (`npm test`, `npm run test:e2e`).

## Reporting a problem

This is a self-hosted project: report security problems privately to the workspace owner rather than in a public issue, and rotate `TOKEN_ENCRYPTION_KEY` only together with reconnecting Meta accounts (stored tokens can't be decrypted with a new key).
