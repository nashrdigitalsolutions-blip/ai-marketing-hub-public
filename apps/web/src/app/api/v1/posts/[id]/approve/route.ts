import { postDecisionSchema } from "@aimh/shared";
import { approvePost } from "@/lib/services/posts";
import { apiHandler, json } from "@/lib/api";
import { auditPost } from "@/lib/post-audit";

export const POST = apiHandler({ permission: "approval:decide", body: postDecisionSchema }, async ({ session, params, meta, body }) => {
  const orgId = session.user.organizationId;
  const result = { post: await approvePost(orgId, session.user.id, params.id!, body.note) };
  await auditPost(session, meta, "post.approved", params.id!, { note: body.note });
  return json(result);
});
