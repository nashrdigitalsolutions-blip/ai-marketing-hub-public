/**
 * Background worker: publishes scheduled posts, finishes any customer
 * messages the support agent has not handled yet (webhook fallback), creates
 * due lead follow-ups and refreshes ad insights every few hours. Phase 7 adds
 * approval housekeeping (expiry + approver notifications), the daily AI
 * marketing report, one extra try for publications that failed for temporary
 * reasons, and account health checks.
 *
 *   npm run worker          # keeps running, checks every PUBLISHER_INTERVAL_SECONDS (default 30)
 *   npm run worker:once     # one tick, then exits (for Windows Task Scheduler / cron)
 *
 * Several workers may run at once: each publication and each inbound message
 * is claimed atomically, so nothing is published or answered twice.
 */
import { prisma } from "@aimh/database";
import { aiConfigFromEnv, createAiProvider } from "@aimh/ai";
import { AccountHealthMonitor, AdsEngine, ApprovalSweeper, ReportEngine } from "@aimh/analytics";
import { InboxEngine } from "@aimh/inbox";
import { Publisher } from "@aimh/publisher";

const intervalMs = Math.max(5, Number(process.env.PUBLISHER_INTERVAL_SECONDS) || 30) * 1000;
const once = process.argv.includes("--once");
const stamp = () => new Date().toISOString();
const log = (m: string) => console.log(`[${stamp()}] ${m}`);
const publisher = new Publisher({ log });
const inbox = new InboxEngine({ log });
const ads = new AdsEngine({ log });
/** Ad insights change slowly: check for due accounts at most every 10 minutes. */
const ADS_CHECK_MS = 10 * 60_000;
let lastAdsCheck = 0;
const aiCfg = aiConfigFromEnv();
const reports = new ReportEngine({ log, ai: aiCfg.provider === "mock" ? null : { provider: createAiProvider(aiCfg), model: aiCfg.model } });
const approvals = new ApprovalSweeper({ log });
const health = new AccountHealthMonitor({ log });
/** Less urgent jobs, each on its own timer. */
const JOBS = { retry: 15 * 60_000, report: 10 * 60_000, health: 60 * 60_000 };
const lastRun = { retry: 0, report: 0, health: 0 };
const due = (k: keyof typeof JOBS) => {
  if (Date.now() - lastRun[k] < JOBS[k]) return false;
  lastRun[k] = Date.now();
  return true;
};

async function housekeeping() {
  try {
    const a = await approvals.run();
    if (a.expired + a.notified > 0) log(`approvals: ${a.notified} announced (${a.notifications} notifications), ${a.expired} expired`);
  } catch (err) {
    console.error(`[${stamp()}] approvals tick failed:`, err instanceof Error ? err.message : err);
  }
  if (due("retry")) {
    try {
      const r = await publisher.requeueFailed();
      if (r.requeued) log(`publishing retry: ${r.requeued} publication(s) get one more try`);
    } catch (err) {
      console.error(`[${stamp()}] publishing retry failed:`, err instanceof Error ? err.message : err);
    }
  }
  if (due("report")) {
    try {
      const r = await reports.generateDue({ trigger: "SCHEDULE" });
      if (r.generated) log(`reports: wrote ${r.generated} daily report(s)`);
    } catch (err) {
      console.error(`[${stamp()}] reports tick failed:`, err instanceof Error ? err.message : err);
    }
  }
  if (due("health")) {
    try {
      const h = await health.run();
      if (h.alerts.length) log(`account health: ${h.alerts.length} account(s) need attention`);
    } catch (err) {
      console.error(`[${stamp()}] account health failed:`, err instanceof Error ? err.message : err);
    }
  }
}

let stopping = false;
let timer: NodeJS.Timeout | undefined;

async function tick() {
  try {
    await publisher.runOnce({ limit: 50 });
  } catch (err) {
    console.error(`[${stamp()}] publisher tick failed:`, err instanceof Error ? err.message : err);
  }
  try {
    const r = await inbox.processPending({ limit: 50 });
    if (r.processed > 0) log(`inbox: handled ${r.processed} message(s) ${JSON.stringify(r.actions)}`);
  } catch (err) {
    console.error(`[${stamp()}] inbox tick failed:`, err instanceof Error ? err.message : err);
  }
  try {
    const f = await inbox.crm.processFollowUps({ limit: 100 });
    if (f.tasksCreated > 0) log(`crm: created ${f.tasksCreated} follow-up task(s)`);
  } catch (err) {
    console.error(`[${stamp()}] crm tick failed:`, err instanceof Error ? err.message : err);
  }
  if (Date.now() - lastAdsCheck >= ADS_CHECK_MS) {
    lastAdsCheck = Date.now();
    try {
      const a = await ads.syncDue({ limit: 10 });
      if (a.synced + a.failed > 0) log(`ads: synced ${a.synced} ad account(s), ${a.failed} failed`);
    } catch (err) {
      console.error(`[${stamp()}] ads tick failed:`, err instanceof Error ? err.message : err);
    }
  }
  await housekeeping();
}

async function main() {
  console.log(`[${stamp()}] AI Marketing Hub worker started (${once ? "single run" : `every ${intervalMs / 1000}s`}, META_MODE=${process.env.META_MODE ?? "mock"})`);
  if (once) {
    const s = await publisher.runOnce({ limit: 200 });
    const i = await inbox.processPending({ limit: 200 });
    const f = await inbox.crm.processFollowUps({ limit: 500 });
    const a = await ads.syncDue({ limit: 50 });
    const ap = await approvals.run();
    const rq = await publisher.requeueFailed();
    const rp = await reports.generateDue({ trigger: "SCHEDULE" });
    const h = await health.run();
    console.log(`[${stamp()}] done: ${JSON.stringify({ ...s, inbox: i, crm: f, ads: a, approvals: { expired: ap.expired, notified: ap.notified }, retry: rq, reports: rp, health: { checked: h.checked, alerts: h.alerts.length } })}`);
    await prisma.$disconnect();
    return;
  }
  const loop = async () => {
    await tick();
    if (!stopping) timer = setTimeout(loop, intervalMs);
  };
  await loop();
}

async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  if (timer) clearTimeout(timer);
  console.log(`[${stamp()}] ${signal} received, stopping worker`);
  await prisma.$disconnect();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
