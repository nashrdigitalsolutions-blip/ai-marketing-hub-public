import "server-only";
import { prisma, type Prisma, type RunStatus } from "@aimh/database";
import { aiConfigFromEnv, createAiProvider } from "@aimh/ai";
import { AccountHealthMonitor, ReportEngine } from "@aimh/analytics";
import { Publisher } from "@aimh/publisher";
import { errors } from "../errors";
import { adsEngine } from "./ads";
import { approvalSweeper } from "./approvals";
import { inboxEngine } from "./inbox";

/**
 * The ten automation workflows. Each one runs the same engine the worker and
 * the app use, scoped to one workspace, and only where the workflow is turned
 * on. n8n triggers them through /api/v1/automation (API key); people can run
 * them from the Automations page. Each run is recorded in automation_logs.
 */

export const WORKFLOW_KEYS = [
  "content-publishing",
  "inbox-automation",
  "lead-generation",
  "comment-automation",
  "ads-analytics",
  "daily-report",
  "approval-notifications",
  "publishing-retry",
  "account-health",
  "lead-follow-up",
] as const;
export type WorkflowKey = (typeof WORKFLOW_KEYS)[number];

export const WORKFLOW_INFO: Record<WorkflowKey, { file: string; what: string; safety: string }> = {
  "content-publishing": {
    file: "content-publishing.json",
    what: "Publishes approved posts whose time has come, with retries and duplicate protection.",
    safety: "Only approved, scheduled posts are published. Nothing is created or approved by the workflow.",
  },
  "inbox-automation": {
    file: "inbox-automation.json",
    what: "Lets the Support agent answer new Instagram and Facebook messages the webhook did not finish.",
    safety: "Auto-replies only inside Meta's 24-hour window and above the confidence threshold; everything else waits for approval.",
  },
  "lead-generation": {
    file: "lead-generation.json",
    what: "Qualifies new conversations: captures leads, scores them and updates the CRM.",
    safety: "Never sends bulk or unsolicited messages; it only reads conversations customers started.",
  },
  "comment-automation": {
    file: "comment-automation.json",
    what: "Runs the Comment agent on new comments: answers simple questions, flags buyers and hides obvious spam.",
    safety: "Spam is hidden (reversible), never deleted. Private replies are always sent by a person.",
  },
  "ads-analytics": {
    file: "ads-analytics.json",
    what: "Refreshes Meta ad insights and re-runs the campaign analysis and recommendations.",
    safety: "Recommendations only. Budget increases and launches become approvals for owners and admins.",
  },
  "daily-report": {
    file: "daily-report.json",
    what: "Writes yesterday's AI marketing report (rules plus an optional local-AI summary).",
    safety: "Numbers come from your data; the AI summary is discarded if it states numbers that are not in the data.",
  },
  "approval-notifications": {
    file: "approval-notifications.json",
    what: "Expires overdue requests and tells approvers about new ones (in-app; n8n can forward by email or chat).",
    safety: "Never approves anything. The notification links to the Approval Center.",
  },
  "publishing-retry": {
    file: "publishing-retry.json",
    what: "Gives publications that failed for temporary reasons one more try.",
    safety: "Never retries posts that may already be live, token problems or content Meta rejected.",
  },
  "account-health": {
    file: "account-health.json",
    what: "Checks social and ad account access and warns before tokens expire.",
    safety: "Reconnecting is always done by a person through Meta's login (no passwords stored).",
  },
  "lead-follow-up": {
    file: "lead-follow-up.json",
    what: "Turns due follow-ups into tasks for the assigned team member and refreshes lead scores.",
    safety: "Creates tasks for people; it never messages customers itself.",
  },
};

export function isWorkflowKey(k: string): k is WorkflowKey {
  return (WORKFLOW_KEYS as readonly string[]).includes(k);
}

let publisher: Publisher | undefined;
const pub = () => (publisher ??= new Publisher({ log: (m) => console.log(m) }));
let reports: ReportEngine | undefined;
export function reportEngine(): ReportEngine {
  if (!reports) {
    const cfg = aiConfigFromEnv();
    reports = new ReportEngine({ ai: cfg.provider === "mock" ? null : { provider: createAiProvider({ ...cfg, timeoutMs: Math.min(cfg.timeoutMs, 45_000) }), model: cfg.model } });
  }
  return reports;
}
let health: AccountHealthMonitor | undefined;
const healthMonitor = () => (health ??= new AccountHealthMonitor());

interface StepResult {
  /** Something happened worth logging. */
  activity: boolean;
  message: string;
  data: Record<string, unknown>;
}

/** Runs one workflow for one workspace. */
async function runStep(key: WorkflowKey, organizationId: string, trigger: "MANUAL" | "AUTOMATION"): Promise<StepResult> {
  switch (key) {
    case "content-publishing": {
      const r = await pub().runOnce({ organizationId, limit: 25 });
      return { activity: r.claimed + r.recovered > 0, message: `${r.published} published, ${r.retrying} retrying, ${r.failed} failed`, data: { ...r } };
    }
    case "inbox-automation":
    case "comment-automation":
    case "lead-generation": {
      const r = await inboxEngine().processPending({ organizationId, limit: 25 });
      const label = key === "lead-generation" ? "conversations qualified" : key === "comment-automation" ? "messages and comments handled" : "messages handled";
      return { activity: r.processed > 0, message: `${r.processed} ${label}`, data: { ...r } };
    }
    case "lead-follow-up": {
      const r = await inboxEngine().crm.processFollowUps({ organizationId, limit: 100 });
      return { activity: r.tasksCreated + r.rescored > 0, message: `${r.tasksCreated} follow-up tasks created, ${r.rescored} leads rescored`, data: { ...r } };
    }
    case "ads-analytics": {
      const r = await adsEngine().syncDue({ organizationId, limit: 5 });
      return { activity: r.synced + r.failed > 0, message: `${r.synced} ad accounts synced${r.failed ? `, ${r.failed} failed` : ""}`, data: { ...r } };
    }
    case "daily-report": {
      const report = await reportEngine().generate(organizationId, { period: "DAILY", trigger: trigger === "MANUAL" ? "USER" : "AUTOMATION" });
      return { activity: true, message: report.headline, data: { reportId: report.id, title: report.title, generatedBy: report.generatedBy, simulated: report.simulated } };
    }
    case "approval-notifications": {
      const r = await approvalSweeper().run({ organizationId });
      return { activity: r.expired + r.notified > 0, message: `${r.notified} new requests announced, ${r.expired} expired`, data: { ...r } };
    }
    case "publishing-retry": {
      const r = await pub().requeueFailed({ organizationId });
      const run = r.requeued ? await pub().runOnce({ organizationId, limit: 25 }) : null;
      return { activity: r.requeued > 0, message: `${r.requeued} failed publications retried${run ? ` (${run.published} published)` : ""}; ${r.needsPerson} need a person`, data: { ...r, run } };
    }
    case "account-health": {
      const r = await healthMonitor().run({ organizationId });
      return { activity: r.alerts.length > 0, message: r.alerts.length ? `${r.alerts.length} accounts need attention` : `${r.checked} accounts checked, all fine`, data: { checked: r.checked, changed: r.changed, alerts: r.alerts } };
    }
  }
}

async function record(organizationId: string, key: WorkflowKey, status: RunStatus, message: string, payload: Record<string, unknown>, started: number, write: boolean) {
  const wf = await prisma.automationWorkflow.findUnique({ where: { organizationId_key: { organizationId, key } }, select: { id: true } });
  if (wf) await prisma.automationWorkflow.update({ where: { id: wf.id }, data: { lastRunAt: new Date(), lastStatus: status } });
  if (write) {
    await prisma.automationLog.create({
      data: { organizationId, workflowId: wf?.id ?? null, event: `${key}.run`, status, message: message.slice(0, 1000), payload: payload as Prisma.InputJsonValue, durationMs: Date.now() - started },
    });
  }
}

export interface WorkflowRunResult {
  organizationId: string;
  status: "SUCCESS" | "FAILED" | "SKIPPED";
  message: string;
  data?: Record<string, unknown>;
}

/**
 * Runs a workflow for one workspace (people, from the app) or for every
 * workspace where it is turned on (n8n). Failures in one workspace don't stop
 * the others.
 */
export async function runWorkflow(key: WorkflowKey, opts: { organizationId?: string; trigger: "MANUAL" | "AUTOMATION" }): Promise<WorkflowRunResult[]> {
  const orgs = opts.organizationId ? [{ id: opts.organizationId }] : await prisma.organization.findMany({ select: { id: true }, orderBy: { createdAt: "asc" } });
  const inactive = new Set(
    (await prisma.automationWorkflow.findMany({ where: { key, isActive: false, organizationId: { in: orgs.map((o) => o.id) } }, select: { organizationId: true } })).map((w) => w.organizationId),
  );
  const out: WorkflowRunResult[] = [];
  for (const org of orgs) {
    const started = Date.now();
    if (inactive.has(org.id)) {
      if (opts.trigger === "MANUAL") throw errors.conflict("This workflow is turned off. Turn it on to run it.");
      out.push({ organizationId: org.id, status: "SKIPPED", message: "Workflow is turned off for this workspace" });
      continue;
    }
    try {
      const r = await runStep(key, org.id, opts.trigger);
      // Routine ticks with nothing to do only update "last run"; manual runs and real work are logged.
      await record(org.id, key, "SUCCESS", `${opts.trigger === "MANUAL" ? "Run by a team member: " : ""}${r.message}`, { trigger: opts.trigger, ...r.data }, started, opts.trigger === "MANUAL" || r.activity);
      out.push({ organizationId: org.id, status: "SUCCESS", message: r.message, data: r.data });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[automation] ${key} failed for ${org.id}:`, err);
      await record(org.id, key, "FAILED", `${key} failed: ${message}`, { trigger: opts.trigger }, started, true).catch(() => undefined);
      out.push({ organizationId: org.id, status: "FAILED", message: message.slice(0, 300) });
    }
  }
  return out;
}

// ───────────────────────────── App (session) side ─────────────────────────────

export async function listWorkflows(organizationId: string) {
  const [rows, counts] = await Promise.all([
    prisma.automationWorkflow.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" } }),
    prisma.automationLog.groupBy({
      by: ["workflowId", "status"],
      where: { organizationId, createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) } },
      _count: { _all: true },
    }),
  ]);
  return rows.map((w) => {
    const info = isWorkflowKey(w.key) ? WORKFLOW_INFO[w.key] : null;
    const mine = counts.filter((c) => c.workflowId === w.id);
    return {
      id: w.id,
      key: w.key,
      name: w.name,
      description: w.description ?? info?.what ?? null,
      safety: info?.safety ?? null,
      file: info?.file ?? null,
      trigger: w.trigger,
      schedule: w.schedule,
      isActive: w.isActive,
      runnable: isWorkflowKey(w.key),
      lastRunAt: w.lastRunAt?.toISOString() ?? null,
      lastStatus: w.lastStatus,
      runs7d: mine.reduce((s, c) => s + c._count._all, 0),
      failures7d: mine.filter((c) => c.status === "FAILED").reduce((s, c) => s + c._count._all, 0),
    };
  });
}
export type WorkflowDto = Awaited<ReturnType<typeof listWorkflows>>[number];

export async function listLogs(organizationId: string, opts: { workflowKey?: string; status?: RunStatus; limit?: number; before?: string } = {}) {
  const wf = opts.workflowKey ? await prisma.automationWorkflow.findUnique({ where: { organizationId_key: { organizationId, key: opts.workflowKey } }, select: { id: true } }) : null;
  if (opts.workflowKey && !wf) throw errors.notFound("Workflow not found");
  const rows = await prisma.automationLog.findMany({
    where: { organizationId, ...(wf ? { workflowId: wf.id } : {}), ...(opts.status ? { status: opts.status } : {}), ...(opts.before ? { createdAt: { lt: new Date(opts.before) } } : {}) },
    include: { workflow: { select: { key: true, name: true } } },
    orderBy: { createdAt: "desc" },
    take: Math.min(opts.limit ?? 40, 100),
  });
  return rows.map((l) => ({
    id: l.id,
    event: l.event,
    status: l.status,
    message: l.message,
    durationMs: l.durationMs,
    workflowKey: l.workflow?.key ?? null,
    workflowName: l.workflow?.name ?? null,
    createdAt: l.createdAt.toISOString(),
  }));
}
export type AutomationLogDto = Awaited<ReturnType<typeof listLogs>>[number];

export async function setWorkflowActive(organizationId: string, key: string, isActive: boolean) {
  const wf = await prisma.automationWorkflow.findUnique({ where: { organizationId_key: { organizationId, key } } });
  if (!wf) throw errors.notFound("Workflow not found");
  const updated = await prisma.automationWorkflow.update({ where: { id: wf.id }, data: { isActive } });
  return updated;
}

/** n8n tells us how a run it executed went (e.g. it sent the report email). */
export async function recordExternalRun(input: { workflowKey: string; organizationId?: string; status: "SUCCESS" | "FAILED" | "SKIPPED"; message?: string; durationMs?: number }) {
  const rows = await prisma.automationWorkflow.findMany({ where: { key: input.workflowKey, ...(input.organizationId ? { organizationId: input.organizationId } : {}) }, select: { id: true, organizationId: true } });
  if (rows.length === 0) throw errors.notFound("No workflow with that key");
  for (const w of rows) {
    await prisma.automationLog.create({
      data: { organizationId: w.organizationId, workflowId: w.id, event: `${input.workflowKey}.n8n`, status: input.status, message: (input.message ?? "Reported by n8n").slice(0, 1000), durationMs: input.durationMs ?? null, payload: { source: "n8n" } },
    });
    await prisma.automationWorkflow.update({ where: { id: w.id }, data: { lastRunAt: new Date(), lastStatus: input.status } });
  }
  return { recorded: rows.length };
}

export function automationKeyConfigured() {
  return (process.env.AUTOMATION_API_KEY ?? "").length >= 24 && process.env.AUTOMATION_API_KEY !== "replace-with-long-random-string";
}
