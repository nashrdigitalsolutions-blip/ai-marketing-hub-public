import { unschedulePost } from "@/lib/services/posts";
import { apiHandler, json } from "@/lib/api";
import { auditPost } from "@/lib/post-audit";

export const POST = apiHandler({ permission: "content:publish" }, async ({ session, params, meta }) => {
  const orgId = session.user.organizationId;
  const result = { post: await unschedulePost(orgId, params.id!) };
  await auditPost(session, meta, "post.unscheduled", params.id!);
  return json(result);
});
