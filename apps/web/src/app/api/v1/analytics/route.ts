import { analyticsQuerySchema } from "@aimh/shared";
import { apiHandler, errors, json } from "@/lib/api";
import { getAnalytics } from "@/lib/services/analytics";

/** GET /api/v1/analytics?days=1|7|30|90&brandId= */
export const GET = apiHandler({ permission: "analytics:read" }, async ({ session, req }) => {
  const parsed = analyticsQuerySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) throw errors.badRequest("Invalid filters", parsed.error.flatten().fieldErrors);
  return json(await getAnalytics(session.user.organizationId, parsed.data));
});
