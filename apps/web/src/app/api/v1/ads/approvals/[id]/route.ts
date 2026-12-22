import { adDecisionSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { actorOf, auditAds } from "@/lib/ads-audit";
import { decideAdApproval } from "@/lib/services/ads";

/** Owners and admins approve or reject ad spend. Approving executes the change on Meta. */
export const POST = apiHandler(
  { permission: "approval:decide_financial", body: adDecisionSchema, rateLimit: { key: "ads-decide", limit: 30 } },
  async ({ session, params, body, meta }) => {
    try {
      const r = await decideAdApproval(actorOf(session), params.id!, body.decision, body.note);
      await auditAds(session, meta, body.decision === "approve" ? "approval.executed" : "approval.rejected", "approval", params.id!, { simulated: r.simulated });
      return json(r);
    } catch (err) {
      if (body.decision === "approve") await auditAds(session, meta, "approval.execution_failed", "approval", params.id!, { error: err instanceof Error ? err.message.slice(0, 300) : "unknown" });
      throw err;
    }
  },
);
