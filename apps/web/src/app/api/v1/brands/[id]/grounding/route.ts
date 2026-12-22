import { apiHandler, json } from "@/lib/api";
import { buildBrandGroundingContext } from "@/lib/services/brands";

/** The exact brand context AI agents receive, for review on the Brand Knowledge page. */
export const GET = apiHandler({ permission: "brand:read" }, async ({ session, params }) => {
  return json({ context: await buildBrandGroundingContext(session.user.organizationId, params.id!) });
});
