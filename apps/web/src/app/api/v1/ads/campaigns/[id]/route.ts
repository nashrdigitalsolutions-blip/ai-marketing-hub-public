import { updateCampaignSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { actorOf, auditAds } from "@/lib/ads-audit";
import { deleteDraft, getCampaignDetail, updateCampaign } from "@/lib/services/ads";

export const GET = apiHandler({ permission: "ads:read" }, async ({ session, params, req }) => {
  const days = Number(req.nextUrl.searchParams.get("days") ?? 14);
  return json(await getCampaignDetail(session.user.organizationId, params.id!, [7, 14, 30, 60].includes(days) ? days : 14));
});

/** Cuts and pauses apply at once; raising the budget or resuming becomes an approval request. */
export const PATCH = apiHandler(
  { permission: "ads:manage", body: updateCampaignSchema, rateLimit: { key: "ads-update", limit: 30 } },
  async ({ session, params, body, meta }) => {
    const r = await updateCampaign(actorOf(session), params.id!, body);
    await auditAds(session, meta, r.outcome === "applied" ? "campaign.updated" : "campaign.change_requested", "campaign", params.id!, {
      dailyBudget: body.dailyBudget ?? null,
      budgetLimit: body.budgetLimit ?? null,
      status: body.status ?? null,
      ...(r.outcome === "approval_requested" ? { approvalId: r.approval.id } : { changes: r.changes }),
    });
    return json(r);
  },
);

export const DELETE = apiHandler({ permission: "ads:manage" }, async ({ session, params, meta }) => {
  const r = await deleteDraft(session.user.organizationId, params.id!);
  await auditAds(session, meta, "campaign.draft_deleted", "campaign", params.id!, { name: r.name });
  return json({ ok: true });
});
