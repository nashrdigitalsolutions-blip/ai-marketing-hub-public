import { adsOverviewQuerySchema } from "@aimh/shared";
import { apiHandler, errors, json } from "@/lib/api";
import { getAdsOverview } from "@/lib/services/ads";

/** GET /api/v1/ads?days=&brandId=&adAccountId= → KPIs with period-over-period change, daily trend, campaigns. */
export const GET = apiHandler({ permission: "ads:read" }, async ({ session, req }) => {
  const parsed = adsOverviewQuerySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) throw errors.badRequest("Invalid filters", parsed.error.flatten().fieldErrors);
  return json(await getAdsOverview(session.user.organizationId, parsed.data));
});
