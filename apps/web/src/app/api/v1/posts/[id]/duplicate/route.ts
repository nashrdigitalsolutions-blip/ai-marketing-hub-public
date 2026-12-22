import { duplicatePost } from "@/lib/services/posts";
import { apiHandler, json } from "@/lib/api";
import { auditPost } from "@/lib/post-audit";

export const POST = apiHandler({ permission: "content:write" }, async ({ session, params, meta }) => {
  const orgId = session.user.organizationId;
  const post = await duplicatePost(orgId, session.user.id, params.id!);
  const result = { post };
  await auditPost(session, meta, "post.duplicated", params.id!, { newPostId: post.id });
  return json(result);
});
