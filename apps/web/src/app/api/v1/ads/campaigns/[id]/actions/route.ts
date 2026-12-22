import { adRecommendationRequestSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { actorOf, auditAds } from "@/lib/ads-audit";
import { actOnRecommendation } from "@/lib/services/ads";

/** Acts on an Ads agent recommendation or asks to launch a draft. Spend increases always need approval. */
export const POST = apiHandler(
  { permission: "ads:manage", body: adRecommendationRequestSchema, rateLimit: { key: "ads-action", limit: 30 } },
  async ({ session, params, body, meta }) => {
    const r = await actOnRecommendation(actorOf(session), params.id!, body);
    await auditAds(session, meta, r.outcome === "applied" ? "campaign.updated" : "campaign.change_requested", "campaign", params.id!, {
      action: body.type,
      proposedDailyBudget: body.proposedDailyBudget ?? null,
      ...(r.outcome === "approval_requested" ? { approvalId: r.approval.id } : { changes: r.changes }),
    });
    return json(r);
  },
);
