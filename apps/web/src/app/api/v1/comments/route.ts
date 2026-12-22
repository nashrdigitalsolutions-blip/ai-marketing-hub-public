import { commentListQuerySchema } from "@aimh/shared";
import { apiHandler, errors, json } from "@/lib/api";
import { commentSummary, listComments } from "@/lib/services/comments";

/** GET /api/v1/comments?view=&brandId=&accountId=&q=&page= → comments with how the agent handled them, plus a 30-day summary. */
export const GET = apiHandler({ permission: "inbox:read" }, async ({ session, req }) => {
  const parsed = commentListQuerySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) throw errors.badRequest("Invalid filters", parsed.error.flatten().fieldErrors);
  const orgId = session.user.organizationId;
  const [list, summary] = await Promise.all([
    listComments(orgId, parsed.data),
    commentSummary(orgId, { brandId: parsed.data.brandId, accountId: parsed.data.accountId }),
  ]);
  return json({ ...list, summary });
});
