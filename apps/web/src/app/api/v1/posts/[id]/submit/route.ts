import { submitForApproval } from "@/lib/services/posts";
import { apiHandler, json } from "@/lib/api";
import { auditPost } from "@/lib/post-audit";

export const POST = apiHandler({ permission: "content:write" }, async ({ session, params, meta }) => {
  const orgId = session.user.organizationId;
  const result = { post: await submitForApproval(orgId, session.user.id, params.id!) };
  await auditPost(session, meta, "post.submitted_for_approval", params.id!);
  return json(result);
});
