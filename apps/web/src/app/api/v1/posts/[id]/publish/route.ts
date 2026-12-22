import { publishNowSchema } from "@aimh/shared";
import { getOrgTimezone, publishNow } from "@/lib/services/posts";
import { apiHandler, json } from "@/lib/api";
import { auditPost } from "@/lib/post-audit";

export const POST = apiHandler({ permission: "content:publish", body: publishNowSchema }, async ({ session, params, meta, body }) => {
  const orgId = session.user.organizationId;
  const result = await publishNow(orgId, params.id!, body.accountIds, await getOrgTimezone(orgId));
  await auditPost(session, meta, "post.publish_now", params.id!, { accountIds: body.accountIds, outcomes: result.outcomes });
  return json(result);
});
