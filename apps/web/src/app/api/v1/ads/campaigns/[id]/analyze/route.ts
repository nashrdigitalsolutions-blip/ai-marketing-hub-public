import { apiHandler, json } from "@/lib/api";
import { reanalyzeCampaign } from "@/lib/services/ads";

export const POST = apiHandler({ permission: "ads:manage", rateLimit: { key: "ads-analyze", limit: 30 } }, async ({ session, params }) =>
  json({ analysis: await reanalyzeCampaign(session.user.organizationId, params.id!) }),
);
