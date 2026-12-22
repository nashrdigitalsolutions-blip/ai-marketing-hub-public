import { approvalDecisionSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { actorOf } from "@/lib/ads-audit";
import { audit } from "@/lib/audit";
import { decideApproval } from "@/lib/services/approvals";

/**
 * POST: approve or reject. Who may decide depends on the type (financial
 * requests: owners and admins); the service checks it, so the route only
 * needs read access.
 */
export const POST = apiHandler(
  { permission: "approval:read", body: approvalDecisionSchema, rateLimit: { key: "approval-decide", limit: 60 } },
  async ({ session, params, body, meta }) => {
    const base = { organizationId: session.user.organizationId, userId: session.user.id, entityType: "approval", entityId: params.id!, ipAddress: meta.ip, userAgent: meta.userAgent };
    try {
      const r = await decideApproval(actorOf(session), params.id!, body);
      await audit({ ...base, action: body.decision === "approve" ? "approval.approved" : "approval.rejected", metadata: { type: r.approval.type, status: r.status, edited: Boolean(body.edit), simulated: r.simulated ?? null } });
      return json(r);
    } catch (err) {
      await audit({ ...base, action: "approval.decision_failed", metadata: { decision: body.decision, error: err instanceof Error ? err.message.slice(0, 300) : "unknown" } });
      throw err;
    }
  },
);
