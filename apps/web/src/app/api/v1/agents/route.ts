import { apiHandler, json } from "@/lib/api";
import { agentActivity, aiHealth, listAgentSettings } from "@/lib/services/agents";

/** GET /api/v1/agents?brandId= — per-brand agent settings, AI status and recent activity. */
export const GET = apiHandler({ permission: "settings:read" }, async ({ session, req }) => {
  const orgId = session.user.organizationId;
  const [brands, activity, ai] = await Promise.all([
    listAgentSettings(orgId, req.nextUrl.searchParams.get("brandId")),
    agentActivity(orgId),
    aiHealth(),
  ]);
  return json({ brands, activity, ai });
});
