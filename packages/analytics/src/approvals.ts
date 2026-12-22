/**
 * Approval housekeeping, run by the worker, the cron route and n8n:
 *  - expires requests whose deadline passed (and undoes what was waiting on
 *    them, e.g. a campaign launch goes back to draft, an AI reply whose
 *    24-hour window closed is kept as a draft for a person), and
 *  - tells the people who may decide each new request (in-app
 *    notifications; n8n can forward the same list by email or chat).
 * Nothing here approves or executes anything.
 */
import { prisma as defaultPrisma, type Prisma, type PrismaClient } from "@aimh/database";
import { approvalPermission, APPROVAL_TYPE_LABELS, hasPermission, type ApprovalTypeName, type Role } from "@aimh/shared";

export const APPROVAL_WORKFLOW_KEY = "approval-notifications";

export interface ApprovalSweepDeps {
  prisma?: PrismaClient;
  now?: () => Date;
  log?: (msg: string) => void;
}

export interface AnnouncedApproval {
  id: string;
  organizationId: string;
  type: string;
  riskLevel: string;
  title: string;
  brand: string | null;
  /** Path in the app; n8n prefixes it with the app URL. */
  href: string;
}

export interface SweepResult {
  expired: number;
  notified: number;
  notifications: number;
  announced: AnnouncedApproval[];
}

export class ApprovalSweeper {
  readonly prisma: PrismaClient;
  private readonly now: () => Date;
  private readonly log: (msg: string) => void;

  constructor(deps: ApprovalSweepDeps = {}) {
    this.prisma = deps.prisma ?? defaultPrisma;
    this.now = deps.now ?? (() => new Date());
    this.log = deps.log ?? ((m) => console.error(m));
  }

  async run(opts: { organizationId?: string; limit?: number } = {}): Promise<SweepResult> {
    const expired = await this.expireDue(opts);
    const { approvals, notifications, announced } = await this.notifyNew(opts);
    return { expired, notified: approvals, notifications, announced };
  }

  /** Marks overdue PENDING requests as EXPIRED and releases what they held. */
  async expireDue(opts: { organizationId?: string; limit?: number } = {}): Promise<number> {
    const db = this.prisma;
    const now = this.now();
    const due = await db.approval.findMany({
      where: { status: "PENDING", expiresAt: { lt: now }, ...(opts.organizationId ? { organizationId: opts.organizationId } : {}) },
      take: opts.limit ?? 200,
      orderBy: { expiresAt: "asc" },
    });
    let count = 0;
    for (const a of due) {
      const claimed = await db.approval.updateMany({
        where: { id: a.id, status: "PENDING" },
        data: { status: "EXPIRED", decisionNote: a.decisionNote ?? "Expired before anyone decided." },
      });
      if (claimed.count === 0) continue;
      count++;
      const p = (a.payload ?? {}) as Record<string, unknown>;
      try {
        if ((a.type === "AD_CAMPAIGN" || a.type === "BUDGET_CHANGE") && p.action === "LAUNCH" && typeof p.campaignId === "string") {
          await db.campaign.updateMany({ where: { id: p.campaignId, organizationId: a.organizationId, status: "PENDING_APPROVAL" }, data: { status: "DRAFT" } });
        }
        if (a.type === "AI_REPLY" && a.entityType === "message" && a.entityId) {
          // The automated reply window closed: keep the text as a suggestion a person can still send.
          const m = await db.message.findFirst({ where: { id: a.entityId, organizationId: a.organizationId, status: "PENDING_APPROVAL" }, select: { conversationId: true } });
          if (m) {
            await db.message.update({ where: { id: a.entityId }, data: { status: "DRAFT", aiFlags: { push: "Approval expired: the 24-hour reply window closed" } } });
            await db.conversation.updateMany({ where: { id: m.conversationId, status: "PENDING" }, data: { status: "ESCALATED", mode: "HUMAN", escalationReason: "AI reply was not approved within the 24-hour window" } });
          }
        }
        if (a.type === "CONTENT_PUBLISH" && a.entityType === "post" && a.entityId) {
          await db.post.updateMany({ where: { id: a.entityId, organizationId: a.organizationId, status: "PENDING_APPROVAL" }, data: { status: "DRAFT" } });
        }
      } catch (err) {
        this.log(`[approvals] cleanup after expiry failed for ${a.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (a.requestedById) {
        await db.notification.create({
          data: {
            organizationId: a.organizationId,
            userId: a.requestedById,
            type: "approval.expired",
            title: `Expired: ${a.title}`.slice(0, 200),
            body: "Nobody decided in time. Ask again if it is still needed.",
            href: `/approvals?id=${a.id}`,
            entityType: "approval",
            entityId: a.id,
          },
        });
      }
    }
    if (count > 0) {
      const byOrg = new Map<string, number>();
      for (const a of due) byOrg.set(a.organizationId, (byOrg.get(a.organizationId) ?? 0) + 1);
      for (const [orgId, n] of byOrg) await this.logRun(orgId, "approvals.expired", "SUCCESS", `${n} approval request${n === 1 ? "" : "s"} expired`, { expired: n });
    }
    return count;
  }

  /** In-app notification to everyone allowed to decide each new request; marks them notified. */
  async notifyNew(opts: { organizationId?: string; limit?: number } = {}): Promise<{ approvals: number; notifications: number; announced: AnnouncedApproval[] }> {
    const db = this.prisma;
    const fresh = await db.approval.findMany({
      where: { status: "PENDING", notifiedAt: null, ...(opts.organizationId ? { organizationId: opts.organizationId } : {}) },
      include: { brand: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
      take: opts.limit ?? 100,
    });
    if (fresh.length === 0) return { approvals: 0, notifications: 0, announced: [] };

    const orgIds = [...new Set(fresh.map((a) => a.organizationId))];
    const users = await db.user.findMany({ where: { organizationId: { in: orgIds }, status: "ACTIVE" }, select: { id: true, organizationId: true, role: true } });

    let notifications = 0;
    let approvals = 0;
    const announced: AnnouncedApproval[] = [];
    for (const a of fresh) {
      const claimed = await db.approval.updateMany({ where: { id: a.id, notifiedAt: null }, data: { notifiedAt: this.now() } });
      if (claimed.count === 0) continue;
      approvals++;
      announced.push({ id: a.id, organizationId: a.organizationId, type: a.type, riskLevel: a.riskLevel, title: a.title, brand: a.brand?.name ?? null, href: `/approvals?id=${a.id}` });
      const perm = approvalPermission(a.type as ApprovalTypeName);
      const recipients = users.filter((u) => u.organizationId === a.organizationId && u.id !== a.requestedById && hasPermission(u.role as Role, perm));
      if (recipients.length === 0) continue;
      const label = APPROVAL_TYPE_LABELS[a.type as ApprovalTypeName];
      const data: Prisma.NotificationCreateManyInput[] = recipients.map((u) => ({
        organizationId: a.organizationId,
        userId: u.id,
        type: "approval.requested",
        title: `${a.riskLevel === "HIGH" ? "High-risk approval: " : "Approval needed: "}${a.title}`.slice(0, 200),
        body: [label, a.brand?.name, a.requestedByAgent ? `requested by ${a.requestedByAgent}` : null].filter(Boolean).join(" · "),
        href: `/approvals?id=${a.id}`,
        entityType: "approval",
        entityId: a.id,
      }));
      await db.notification.createMany({ data });
      notifications += data.length;
    }
    if (approvals > 0) {
      for (const orgId of orgIds) {
        const n = fresh.filter((a) => a.organizationId === orgId).length;
        await this.logRun(orgId, "approvals.notified", "SUCCESS", `Approvers told about ${n} new request${n === 1 ? "" : "s"}`, { approvals: n });
      }
    }
    return { approvals, notifications, announced };
  }

  private async logRun(organizationId: string, event: string, status: "SUCCESS" | "FAILED", message: string, payload: Record<string, unknown>) {
    try {
      const wf = await this.prisma.automationWorkflow.findUnique({ where: { organizationId_key: { organizationId, key: APPROVAL_WORKFLOW_KEY } }, select: { id: true } });
      await this.prisma.automationLog.create({ data: { organizationId, workflowId: wf?.id ?? null, event, status, message, payload: payload as Prisma.InputJsonValue, durationMs: 0 } });
      if (wf) await this.prisma.automationWorkflow.update({ where: { id: wf.id }, data: { lastRunAt: this.now(), lastStatus: status } });
    } catch (err) {
      this.log(`[approvals] could not write automation log: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
