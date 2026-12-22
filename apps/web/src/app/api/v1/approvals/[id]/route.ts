import { approvalEditSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { actorOf } from "@/lib/ads-audit";
import { audit } from "@/lib/audit";
import { editApproval, getApproval } from "@/lib/services/approvals";

/** GET: the request with a preview of what approving it will do. */
export const GET = apiHandler({ permission: "approval:read" }, async ({ session, params }) => json({ approval: await getApproval(actorOf(session), params.id!) }));

/** PATCH: edit a pending request (caption, reply text, budget amount or description). Permission depends on the type. */
export const PATCH = apiHandler(
  { permission: "approval:read", body: approvalEditSchema, rateLimit: { key: "approval-edit", limit: 60 } },
  async ({ session, params, body, meta }) => {
    const r = await editApproval(actorOf(session), params.id!, body);
    await audit({
      organizationId: session.user.organizationId,
      userId: session.user.id,
      action: "approval.edited",
      entityType: "approval",
      entityId: params.id!,
      metadata: { type: r.approval.type, changes: r.changes, ...(body.proposedDailyBudget !== undefined ? { proposedDailyBudget: body.proposedDailyBudget } : {}) },
      ipAddress: meta.ip,
      userAgent: meta.userAgent,
    });
    return json(r);
  },
);
