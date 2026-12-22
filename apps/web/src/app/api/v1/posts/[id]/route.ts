import { updatePostSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { auditPost } from "@/lib/post-audit";
import { deletePost, getPost, updatePost } from "@/lib/services/posts";

export const GET = apiHandler({ permission: "content:read" }, async ({ session, params }) => {
  return json({ post: await getPost(session.user.organizationId, params.id!) });
});

/** Edits content. Editing approved/scheduled content sends it back to draft. */
export const PATCH = apiHandler({ permission: "content:write", body: updatePostSchema }, async ({ session, params, body, meta }) => {
  const result = await updatePost(session.user.organizationId, params.id!, body);
  await auditPost(session, meta, result.resetToDraft ? "post.updated_reset_to_draft" : "post.updated", params.id!, { fields: Object.keys(body) });
  return json(result);
});

export const DELETE = apiHandler({ permission: "content:write" }, async ({ session, params, meta }) => {
  const r = await deletePost(session.user.organizationId, params.id!);
  await auditPost(session, meta, "post.deleted", params.id!, { title: r.title });
  return json({ ok: true });
});
