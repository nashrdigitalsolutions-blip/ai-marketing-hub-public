import type { NextRequest } from "next/server";
import { Publisher } from "@aimh/publisher";
import { inboxEngine } from "@/lib/services/inbox";
import { adsEngine } from "@/lib/services/ads";
import { approvalSweeper } from "@/lib/services/approvals";
import { reportEngine } from "@/lib/services/automations";
import { safeEqual } from "@aimh/shared/server";
import { apiHandler, errors, json } from "@/lib/api";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorize(req: NextRequest) {
  const secret = process.env.CRON_SECRET ?? "";
  if (secret.length < 16) throw errors.serviceUnavailable("CRON_SECRET is not configured (min. 16 characters)");
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : (req.headers.get("x-cron-secret") ?? "");
  if (!token || !safeEqual(token, secret)) throw errors.unauthorized();
}

/**
 * Scheduler tick for hosts without a long-running worker (Vercel Cron, n8n,
 * Windows Task Scheduler + curl). Same logic as `npm run worker`: publishes
 * due posts, lets the support agent finish any unanswered messages, turns
 * due lead follow-ups into tasks, refreshes ad insights older than 6 hours,
 * expires/announces approval requests, gives temporarily failed publications
 * one more try and writes yesterday's daily report if it is missing.
 */
const run = apiHandler({ auth: false, rateLimit: { key: "cron-publish", limit: 30 } }, async ({ req }) => {
  authorize(req);
  const summary = await new Publisher({ log: (m) => console.log(m) }).runOnce({ limit: 25 });
  const inbox = await inboxEngine().processPending({ limit: 25 });
  const crm = await inboxEngine().crm.processFollowUps({ limit: 100 });
  const ads = await adsEngine().syncDue({ limit: 5 });
  const approvals = await approvalSweeper().run();
  const retry = await new Publisher({ log: (m) => console.log(m) }).requeueFailed({ limit: 25 });
  const reports = await reportEngine().generateDue({ limit: 3, trigger: "SCHEDULE" });
  return json({ ok: true, ...summary, inbox, crm, ads, approvals: { expired: approvals.expired, notified: approvals.notified }, retry, reports });
});

export const GET = run;
export const POST = run;
