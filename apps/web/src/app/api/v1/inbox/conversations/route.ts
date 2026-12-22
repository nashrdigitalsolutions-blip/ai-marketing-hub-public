import { inboxListQuerySchema } from "@aimh/shared";
import { apiHandler, errors, json } from "@/lib/api";
import { inboxCounts, listConversations } from "@/lib/services/inbox";

/** GET /api/v1/inbox/conversations?view=&channel=&mode=&q=&brandId=&accountId=&cursor= */
export const GET = apiHandler({ permission: "inbox:read" }, async ({ session, req }) => {
  const parsed = inboxListQuerySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) throw errors.badRequest("Invalid filters", parsed.error.flatten().fieldErrors);
  const orgId = session.user.organizationId;
  const [list, counts] = await Promise.all([
    listConversations(orgId, session.user.id, parsed.data),
    inboxCounts(orgId, session.user.id, parsed.data.brandId),
  ]);
  return json({ ...list, counts });
});
