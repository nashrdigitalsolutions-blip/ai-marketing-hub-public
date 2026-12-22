import { postDecisionSchema } from "@aimh/shared";
import { rejectPost } from "@/lib/services/posts";
import { apiHandler, json } from "@/lib/api";
import { auditPost } from "@/lib/post-audit";

export const POST = apiHandler({ permission: "approval:decide", body: postDecisionSchema }, async ({ session, params, meta, body }) => {
  const orgId = session.user.organizationId;
  const result = { post: await rejectPost(orgId, session.user.id, params.id!, body.note) };
  await auditPost(session, meta, "post.rejected", params.id!, { note: body.note });
  return json(result);
});
