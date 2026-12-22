import { bulkApprovalSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { actorOf } from "@/lib/ads-audit";
import { audit } from "@/lib/audit";
import { bulkDecide } from "@/lib/services/approvals";

/** POST: decide up to 25 low-risk, non-financial requests at once. */
export const POST = apiHandler(
  { permission: "approval:decide", body: bulkApprovalSchema, rateLimit: { key: "approval-bulk", limit: 10 } },
  async ({ session, body, meta }) => {
    const r = await bulkDecide(actorOf(session), body.ids, body.decision, body.note);
    await audit({
      organizationId: session.user.organizationId,
      userId: session.user.id,
      action: `approval.bulk_${body.decision === "approve" ? "approved" : "rejected"}`,
      entityType: "approval",
      metadata: { ids: body.ids, succeeded: r.succeeded, failed: r.failed },
      ipAddress: meta.ip,
      userAgent: meta.userAgent,
    });
    return json(r);
  },
);
