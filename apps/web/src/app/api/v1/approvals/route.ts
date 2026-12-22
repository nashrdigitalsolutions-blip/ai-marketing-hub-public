import { approvalListQuerySchema } from "@aimh/shared";
import { apiHandler, errors, json } from "@/lib/api";
import { actorOf } from "@/lib/ads-audit";
import { listApprovals } from "@/lib/services/approvals";

/** GET /api/v1/approvals?view=pending|history|all&type=&status=&risk=&brandId=&q=&page= */
export const GET = apiHandler({ permission: "approval:read" }, async ({ session, req }) => {
  const parsed = approvalListQuerySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) throw errors.badRequest("Invalid filters", parsed.error.flatten().fieldErrors);
  return json(await listApprovals(actorOf(session), parsed.data));
});
