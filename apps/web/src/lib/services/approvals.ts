import "server-only";
import { prisma, Prisma, type Approval } from "@aimh/database";
import { ApprovalSweeper } from "@aimh/analytics";
import {
  APPROVAL_TYPE_LABELS,
  approvalPermission,
  canDecideApproval,
  FINANCIAL_APPROVAL_TYPES,
  hasPermission,
  type ApprovalEditInput,
  type ApprovalListQuery,
  type ApprovalTypeName,
} from "@aimh/shared";
import { errors } from "../errors";
import { adsEngine, decideAdApproval, type Actor } from "./ads";
import { approveReply, rejectReply } from "./inbox";
import { approvePost, contentWarnings, rejectPost } from "./posts";

/**
 * Approval Center: one place for every request that needs a person —
 * content publishing, AI replies, sales offers, ad launches, budget changes
 * and important customer actions. Deciding here runs the same code as the
 * module the request came from (publishing, inbox, ads), so the same safety
 * checks apply. Financial requests are for owners and admins only, are never
 * decided in bulk, and run through the budget guard again when executed.
 */

const DAY = 86_400_000;

let sweeper: ApprovalSweeper | undefined;
export function approvalSweeper(): ApprovalSweeper {
  sweeper ??= new ApprovalSweeper();
  return sweeper;
}

type ApprovalRow = Approval & {
  brand: { id: string; name: string; primaryColor: string | null } | null;
  socialAccount: { id: string; name: string; platform: string; isMock: boolean } | null;
  requestedBy: { name: string } | null;
  decidedBy: { name: string } | null;
};

const include = {
  brand: { select: { id: true, name: true, primaryColor: true } },
  socialAccount: { select: { id: true, name: true, platform: true, isMock: true } },
  requestedBy: { select: { name: true } },
  decidedBy: { select: { name: true } },
} satisfies Prisma.ApprovalInclude;

export type ExecutionState = "waiting" | "approved" | "done" | "failed" | "rejected" | "expired";

function execution(a: Approval): { state: ExecutionState; label: string } {
  switch (a.status) {
    case "PENDING":
      return { state: "waiting", label: a.expiresAt ? "Waiting for a decision (expires)" : "Waiting for a decision" };
    case "APPROVED":
      if (a.type === "CONTENT_PUBLISH") return { state: "approved", label: "Approved — schedule or publish it from the Calendar" };
      if (a.type === "AI_REPLY") return { state: "approved", label: "Approved — reply is being sent" };
      if (a.type === "SALES_OFFER" || a.type === "CUSTOMER_ACTION") return { state: "approved", label: "Approved — a team member carries it out (nothing is sent automatically)" };
      return { state: "approved", label: "Approved" };
    case "EXECUTED":
      return { state: "done", label: a.type === "AI_REPLY" ? "Reply sent" : "Carried out" };
    case "FAILED":
      return { state: "failed", label: a.executionError ? `Failed: ${a.executionError}` : "Failed" };
    case "REJECTED":
      return { state: "rejected", label: "Rejected — nothing was changed" };
    case "EXPIRED":
      return { state: "expired", label: "Expired — nobody decided in time" };
  }
}

function toDto(a: ApprovalRow, actor: Actor) {
  const type = a.type as ApprovalTypeName;
  const canDecide = a.status === "PENDING" && canDecideApproval(actor.role, type);
  return {
    id: a.id,
    type,
    typeLabel: APPROVAL_TYPE_LABELS[type],
    status: a.status,
    riskLevel: a.riskLevel,
    title: a.title,
    summary: a.summary,
    aiReasoning: a.aiReasoning,
    requestedByAgent: a.requestedByAgent,
    requestedBy: a.requestedBy?.name ?? null,
    decidedBy: a.decidedBy?.name ?? null,
    decisionNote: a.decisionNote,
    executionError: a.executionError,
    brand: a.brand ? { id: a.brand.id, name: a.brand.name, color: a.brand.primaryColor } : null,
    account: a.socialAccount ? { id: a.socialAccount.id, name: a.socialAccount.name, platform: a.socialAccount.platform, isMock: a.socialAccount.isMock } : null,
    entityType: a.entityType,
    entityId: a.entityId,
    financial: FINANCIAL_APPROVAL_TYPES.includes(type),
    canDecide,
    /** Why the viewer can't decide, when they can't. */
    decideBlockedReason:
      a.status !== "PENDING" ? null : canDecide ? null : FINANCIAL_APPROVAL_TYPES.includes(type) ? "Only owners and admins can approve money or offers." : "Your role can't decide this request.",
    execution: execution(a),
    edited: Boolean(a.editedAt),
    createdAt: a.createdAt.toISOString(),
    decidedAt: a.decidedAt?.toISOString() ?? null,
    executedAt: a.executedAt?.toISOString() ?? null,
    expiresAt: a.expiresAt?.toISOString() ?? null,
  };
}
export type ApprovalDto = ReturnType<typeof toDto>;

function listWhere(organizationId: string, q: ApprovalListQuery): Prisma.ApprovalWhereInput {
  const where: Prisma.ApprovalWhereInput = { organizationId };
  if (q.view === "pending") where.status = "PENDING";
  else if (q.view === "history") where.status = q.status && q.status !== "PENDING" ? q.status : { not: "PENDING" };
  else if (q.status) where.status = q.status;
  if (q.type) where.type = q.type;
  if (q.risk) where.riskLevel = q.risk;
  if (q.brandId) where.brandId = q.brandId;
  if (q.q) {
    where.OR = [
      { title: { contains: q.q, mode: "insensitive" } },
      { summary: { contains: q.q, mode: "insensitive" } },
    ];
  }
  return where;
}

export async function listApprovals(actor: Actor, q: ApprovalListQuery) {
  const where = listWhere(actor.organizationId, q);
  const now = new Date();
  const [rows, total, byType, highRisk, expiringSoon, decidedToday] = await Promise.all([
    prisma.approval.findMany({
      where,
      include,
      // Pending: riskiest and soonest-expiring first. History: most recent decision first.
      orderBy: q.view === "pending" ? [{ riskLevel: "desc" }, { expiresAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }] : [{ decidedAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
      skip: (q.page - 1) * q.limit,
      take: q.limit,
    }),
    prisma.approval.count({ where }),
    prisma.approval.groupBy({ by: ["type"], where: { organizationId: actor.organizationId, status: "PENDING" }, _count: { _all: true } }),
    prisma.approval.count({ where: { organizationId: actor.organizationId, status: "PENDING", riskLevel: "HIGH" } }),
    prisma.approval.count({ where: { organizationId: actor.organizationId, status: "PENDING", expiresAt: { gte: now, lt: new Date(now.getTime() + DAY) } } }),
    prisma.approval.count({ where: { organizationId: actor.organizationId, decidedAt: { gte: new Date(now.getTime() - DAY) } } }),
  ]);
  const pendingByType = Object.fromEntries(byType.map((r) => [r.type, r._count._all])) as Partial<Record<ApprovalTypeName, number>>;
  return {
    items: rows.map((r) => toDto(r, actor)),
    total,
    page: q.page,
    limit: q.limit,
    summary: {
      pending: byType.reduce((s, r) => s + r._count._all, 0),
      pendingByType,
      highRisk,
      expiringSoon,
      decidedLast24h: decidedToday,
    },
  };
}

async function loadApproval(organizationId: string, id: string): Promise<ApprovalRow> {
  const a = await prisma.approval.findFirst({ where: { id, organizationId }, include });
  if (!a) throw errors.notFound("Approval not found");
  return a;
}

const num = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : Number(d));

/** Everything needed to preview what will happen, by type. */
async function preview(a: ApprovalRow) {
  const orgId = a.organizationId;
  const payload = (a.payload ?? {}) as Record<string, unknown>;
  if (a.entityType === "post" && a.entityId) {
    const p = await prisma.post.findFirst({
      where: { id: a.entityId, organizationId: orgId },
      select: { id: true, title: true, caption: true, hashtags: true, mediaUrls: true, contentType: true, language: true, aiWarnings: true, aiGenerated: true, status: true, scheduledAt: true, cta: true },
    });
    return p
      ? { kind: "post" as const, post: { ...p, scheduledAt: p.scheduledAt?.toISOString() ?? null }, href: `/content?post=${p.id}` }
      : { kind: "missing" as const, message: "The post was deleted." };
  }
  if (a.entityType === "message" && a.entityId) {
    const m = await prisma.message.findFirst({
      where: { id: a.entityId, organizationId: orgId },
      select: { id: true, content: true, status: true, conversationId: true, aiConfidence: true, aiFlags: true, sendError: true },
    });
    if (!m) return { kind: "missing" as const, message: "The reply was deleted." };
    const c = await prisma.conversation.findUnique({
      where: { id: m.conversationId },
      select: {
        id: true,
        channel: true,
        status: true,
        isMock: true,
        customer: { select: { name: true, username: true } },
        messages: { orderBy: { createdAt: "desc" }, take: 6, where: { id: { not: m.id } }, select: { id: true, direction: true, senderType: true, content: true, createdAt: true } },
      },
    });
    return {
      kind: "reply" as const,
      reply: { id: m.id, text: typeof payload.editedReply === "string" ? payload.editedReply : m.content, originalText: m.content, status: m.status, confidence: m.aiConfidence, flags: m.aiFlags, error: m.sendError },
      conversation: c
        ? {
            id: c.id,
            channel: c.channel,
            status: c.status,
            isMock: c.isMock,
            customerName: c.customer.name ?? c.customer.username ?? "Customer",
            messages: c.messages.reverse().map((x) => ({ ...x, createdAt: x.createdAt.toISOString() })),
          }
        : null,
      href: `/inbox?c=${m.conversationId}`,
    };
  }
  if (a.entityType === "campaign" && a.entityId) {
    const c = await prisma.campaign.findFirst({
      where: { id: a.entityId, organizationId: orgId },
      select: {
        id: true,
        name: true,
        status: true,
        objective: true,
        currency: true,
        dailyBudget: true,
        budgetLimit: true,
        healthScore: true,
        isMock: true,
        analysis: true,
        adAccount: { select: { name: true, isMock: true } },
        organization: { select: { adSpendDailyLimit: true } },
      },
    });
    if (!c) return { kind: "missing" as const, message: "The campaign was deleted." };
    const analysis = c.analysis as { last7?: { spend: number; leads: number; cpl: number | null; ctr: number } } | null;
    return {
      kind: "campaign" as const,
      campaign: {
        id: c.id,
        name: c.name,
        status: c.status,
        objective: c.objective,
        currency: c.currency,
        dailyBudget: num(c.dailyBudget),
        budgetLimit: num(c.budgetLimit),
        workspaceDailyLimit: num(c.organization.adSpendDailyLimit),
        healthScore: c.healthScore,
        isMock: c.isMock || Boolean(c.adAccount?.isMock),
        adAccountName: c.adAccount?.name ?? null,
        last7: analysis?.last7 ?? null,
      },
      change: {
        action: typeof payload.action === "string" ? payload.action : null,
        currentDailyBudget: typeof payload.currentDailyBudget === "number" ? payload.currentDailyBudget : num(c.dailyBudget),
        proposedDailyBudget: typeof payload.proposedDailyBudget === "number" ? payload.proposedDailyBudget : null,
        changePercent: typeof payload.changePercent === "number" ? payload.changePercent : null,
      },
      href: `/ads?campaign=${c.id}`,
    };
  }
  // Sales offers and customer actions carry what is proposed in the payload.
  const fields = Object.entries(payload)
    .filter(([, v]) => ["string", "number", "boolean"].includes(typeof v))
    .slice(0, 12)
    .map(([k, v]) => ({ key: k, value: String(v) }));
  const leadId = typeof payload.leadId === "string" ? payload.leadId : null;
  const conversationId = typeof payload.conversationId === "string" ? payload.conversationId : null;
  return { kind: "generic" as const, fields, href: leadId ? `/leads?lead=${leadId}` : conversationId ? `/inbox?c=${conversationId}` : null };
}

export async function getApproval(actor: Actor, id: string) {
  const a = await loadApproval(actor.organizationId, id);
  return { ...toDto(a, actor), canEdit: a.status === "PENDING" && canDecideApproval(actor.role, a.type as ApprovalTypeName), preview: await preview(a) };
}
export type ApprovalDetail = Awaited<ReturnType<typeof getApproval>>;

function assertCanDecide(actor: Actor, a: Approval) {
  const perm = approvalPermission(a.type as ApprovalTypeName);
  if (!hasPermission(actor.role, perm)) {
    throw errors.forbidden(FINANCIAL_APPROVAL_TYPES.includes(a.type as ApprovalTypeName) ? "Only owners and admins can decide money and offers" : "Your role can't decide this request");
  }
}

async function assertNotExpired(a: Approval) {
  if (a.status === "PENDING" && a.expiresAt && a.expiresAt < new Date()) {
    await approvalSweeper().expireDue({ organizationId: a.organizationId });
    throw errors.conflict("This request expired. Ask again if it is still needed.");
  }
}

/**
 * Changes a pending request before it is decided: the caption of a post, the
 * text of an AI reply, the amount of a budget increase, or the description of
 * an offer or customer action. The edit is recorded on the approval.
 */
export async function editApproval(actor: Actor, id: string, edit: ApprovalEditInput) {
  const a = await loadApproval(actor.organizationId, id);
  assertCanDecide(actor, a);
  if (a.status !== "PENDING") throw errors.conflict("Only pending requests can be edited");
  await assertNotExpired(a);
  const payload = { ...((a.payload ?? {}) as Record<string, unknown>) };
  const now = new Date();
  const changes: string[] = [];

  if (a.type === "CONTENT_PUBLISH") {
    if (edit.caption === undefined) throw errors.badRequest("Change the caption to edit a post request");
    const post = await prisma.post.findFirst({ where: { id: a.entityId ?? "", organizationId: a.organizationId } });
    if (!post) throw errors.notFound("The post was deleted");
    if (post.status !== "PENDING_APPROVAL") throw errors.conflict("The post is no longer waiting for approval");
    const warnings = await contentWarnings(a.organizationId, post.brandId, {
      title: post.title,
      caption: edit.caption,
      cta: post.cta,
      platformCaptions: post.platformCaptions as Parameters<typeof contentWarnings>[2]["platformCaptions"],
      extras: post.extras as Parameters<typeof contentWarnings>[2]["extras"],
    });
    await prisma.$transaction([
      prisma.post.update({ where: { id: post.id }, data: { caption: edit.caption, aiWarnings: warnings } }),
      prisma.approval.update({
        where: { id: a.id },
        data: {
          summary: edit.caption.slice(0, 1000),
          riskLevel: warnings.length > 0 ? "MEDIUM" : a.riskLevel === "HIGH" ? "HIGH" : "LOW",
          aiReasoning: warnings.length > 0 ? `Check before approving: ${warnings.join(" ")}` : a.aiReasoning,
          editedAt: now,
        },
      }),
    ]);
    changes.push("caption");
  } else if (a.type === "AI_REPLY") {
    if (edit.reply === undefined) throw errors.badRequest("Change the reply text to edit an AI reply");
    const m = await prisma.message.findFirst({ where: { id: a.entityId ?? "", organizationId: a.organizationId }, select: { status: true, content: true } });
    if (!m || m.status !== "PENDING_APPROVAL") throw errors.conflict("The reply is no longer waiting for approval");
    // Stored on the request; the message itself changes when it is approved, so an edited reply is sent as the team member's words.
    payload.editedReply = edit.reply;
    await prisma.approval.update({ where: { id: a.id }, data: { payload: payload as Prisma.InputJsonValue, summary: edit.reply.slice(0, 500), editedAt: now } });
    changes.push("reply");
  } else if (a.type === "BUDGET_CHANGE" || a.type === "AD_CAMPAIGN") {
    if (edit.proposedDailyBudget === undefined) throw errors.badRequest("Change the proposed daily budget to edit this request");
    if (payload.action !== "INCREASE_BUDGET" || typeof payload.campaignId !== "string") throw errors.badRequest("Only budget increases have an amount to edit");
    const proposed = Math.round(edit.proposedDailyBudget * 100) / 100;
    const current = typeof payload.currentDailyBudget === "number" ? payload.currentDailyBudget : null;
    if (current !== null && proposed <= current) throw errors.badRequest("A budget increase must be higher than the current budget. Lower a budget on the campaign itself.");
    const check = await adsEngine().checkCampaignBudget(payload.campaignId, proposed, true);
    if (!check.ok) throw errors.badRequest(`Budget limit: ${check.problems.join("; ")}`);
    const campaign = await prisma.campaign.findFirst({ where: { id: payload.campaignId, organizationId: a.organizationId }, select: { name: true } });
    const currency = typeof payload.currency === "string" ? payload.currency : "";
    payload.proposedDailyBudget = proposed;
    payload.changePercent = current ? Math.round(((proposed - current) / current) * 100) : null;
    await prisma.approval.update({
      where: { id: a.id },
      data: {
        payload: payload as Prisma.InputJsonValue,
        title: `Increase ${campaign?.name ?? "campaign"} daily budget to ${currency} ${proposed.toLocaleString("en-US")}`.trim().slice(0, 200),
        editedAt: now,
      },
    });
    changes.push("budget");
  } else {
    if (edit.summary === undefined) throw errors.badRequest("Change the description to edit this request");
    await prisma.approval.update({ where: { id: a.id }, data: { summary: edit.summary, editedAt: now } });
    changes.push("summary");
  }
  return { approval: await getApproval(actor, id), changes };
}

export interface DecisionResult {
  status: string;
  message: string;
  simulated?: boolean;
  approval: ApprovalDetail;
}

/** Approves or rejects one request, optionally applying an edit first. */
export async function decideApproval(actor: Actor, id: string, input: { decision: "approve" | "reject"; note?: string; edit?: ApprovalEditInput }): Promise<DecisionResult> {
  const a = await loadApproval(actor.organizationId, id);
  assertCanDecide(actor, a);
  if (a.status !== "PENDING") throw errors.conflict("This request was already decided");
  await assertNotExpired(a);
  if (input.edit && input.decision === "approve") await editApproval(actor, id, input.edit);
  const note = input.note || undefined;
  const type = a.type as ApprovalTypeName;
  let message: string;
  let simulated: boolean | undefined;

  if (type === "CONTENT_PUBLISH" && a.entityType === "post" && a.entityId) {
    if (input.decision === "approve") {
      await approvePost(actor.organizationId, actor.userId, a.entityId, note);
      message = "Approved. Schedule it or publish it from the Calendar.";
    } else {
      await rejectPost(actor.organizationId, actor.userId, a.entityId, note);
      message = "Rejected. The post went back to its author.";
    }
  } else if (type === "AI_REPLY" && a.entityType === "message" && a.entityId) {
    if (input.decision === "approve") {
      const fresh = await prisma.approval.findUniqueOrThrow({ where: { id: a.id }, select: { payload: true } });
      const edited = (fresh.payload as Record<string, unknown>).editedReply;
      const res = await approveReply(actor.organizationId, actor.userId, a.entityId, typeof edited === "string" ? edited : undefined);
      simulated = res.simulated;
      message = res.ok ? `Reply sent${res.simulated ? " (simulated)" : ""}.` : `Approved, but sending failed: ${res.error ?? "unknown error"}. Retry it from the Inbox.`;
    } else {
      await rejectReply(actor.organizationId, actor.userId, a.entityId, note);
      message = "Rejected. The draft was discarded and the conversation is back with the team.";
    }
  } else if ((type === "AD_CAMPAIGN" || type === "BUDGET_CHANGE") && a.entityType === "campaign") {
    const res = await decideAdApproval(actor, a.id, input.decision, note);
    message = res!.message;
    simulated = res!.simulated;
  } else {
    // Sales offers, customer actions and requests without a linked record: the
    // decision is recorded; a person carries it out (never sent automatically).
    const claimed = await prisma.approval.updateMany({
      where: { id: a.id, status: "PENDING" },
      data: { status: input.decision === "approve" ? "APPROVED" : "REJECTED", decidedById: actor.userId, decidedAt: new Date(), decisionNote: note ?? null },
    });
    if (claimed.count === 0) throw errors.conflict("This request was already decided");
    if (input.decision === "approve") {
      const payload = (a.payload ?? {}) as Record<string, unknown>;
      const leadId = typeof payload.leadId === "string" ? payload.leadId : null;
      const lead = leadId ? await prisma.lead.findFirst({ where: { id: leadId, organizationId: a.organizationId }, select: { id: true, brandId: true, assignedToId: true } }) : null;
      const brandId = lead?.brandId ?? a.brandId;
      if (brandId) {
        await prisma.task.create({
          data: {
            organizationId: a.organizationId,
            brandId,
            leadId: lead?.id ?? null,
            assignedToId: lead?.assignedToId ?? a.requestedById ?? actor.userId,
            createdById: actor.userId,
            title: `Carry out approved ${APPROVAL_TYPE_LABELS[type].toLowerCase()}: ${a.title}`.slice(0, 200),
            notes: [a.summary, note ? `Approver's note: ${note}` : null].filter(Boolean).join("\n\n") || null,
            dueAt: new Date(Date.now() + DAY),
            priority: a.riskLevel === "HIGH" ? 2 : 1,
            source: "AUTOMATION",
          },
        });
      }
      message = `Approved. Nothing was sent to the customer automatically${brandId ? ": a follow-up task was created" : ""}.`;
    } else {
      message = "Rejected. Nothing will be offered.";
    }
    if (a.requestedById && a.requestedById !== actor.userId) {
      await prisma.notification.create({
        data: {
          organizationId: a.organizationId,
          userId: a.requestedById,
          type: input.decision === "approve" ? "approval.approved" : "approval.rejected",
          title: `${input.decision === "approve" ? "Approved" : "Not approved"}: ${a.title}`.slice(0, 200),
          body: note ?? null,
          href: `/approvals?id=${a.id}`,
          entityType: "approval",
          entityId: a.id,
        },
      });
    }
  }

  const approval = await getApproval(actor, id);
  return { status: approval.status, message, simulated, approval };
}

/**
 * Decides several low-stakes requests at once. Money and offers are always
 * decided one at a time, after looking at the preview.
 */
export async function bulkDecide(actor: Actor, ids: string[], decision: "approve" | "reject", note?: string) {
  const rows = await prisma.approval.findMany({ where: { organizationId: actor.organizationId, id: { in: ids } }, select: { id: true, type: true, riskLevel: true } });
  if (rows.length !== new Set(ids).size) throw errors.notFound("One or more requests were not found");
  if (decision === "approve") {
    const blocked = rows.filter((r) => FINANCIAL_APPROVAL_TYPES.includes(r.type as ApprovalTypeName) || r.riskLevel === "HIGH");
    if (blocked.length) throw errors.badRequest("High-risk and financial requests must be approved one at a time after checking the preview.");
  }
  const results: { id: string; ok: boolean; message: string }[] = [];
  for (const r of rows) {
    try {
      const res = await decideApproval(actor, r.id, { decision, note });
      results.push({ id: r.id, ok: true, message: res.message });
    } catch (err) {
      results.push({ id: r.id, ok: false, message: err instanceof Error ? err.message : "Failed" });
    }
  }
  return { results, succeeded: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length };
}

export async function pendingApprovalCount(organizationId: string) {
  return prisma.approval.count({ where: { organizationId, status: "PENDING" } });
}
