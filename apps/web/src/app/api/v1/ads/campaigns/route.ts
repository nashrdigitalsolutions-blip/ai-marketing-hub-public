import { createCampaignDraftSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { actorOf, auditAds } from "@/lib/ads-audit";
import { createDraft } from "@/lib/services/ads";

/** Creates a draft campaign. Drafts are local: nothing reaches Meta until a launch is approved. */
export const POST = apiHandler({ permission: "ads:manage", body: createCampaignDraftSchema }, async ({ session, body, meta }) => {
  const r = await createDraft(actorOf(session), body);
  await auditAds(session, meta, "campaign.draft_created", "campaign", r.id, { name: body.name, dailyBudget: body.dailyBudget, budgetLimit: body.budgetLimit });
  return json(r, { status: 201 });
});
