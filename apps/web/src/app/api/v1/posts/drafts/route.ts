import { createDraftsSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { audit } from "@/lib/audit";
import { createDrafts } from "@/lib/services/posts";

/** Adds a generated content calendar as dated drafts (nothing is scheduled). */
export const POST = apiHandler({ permission: "content:write", body: createDraftsSchema }, async ({ session, body, meta }) => {
  const posts = await createDrafts(session.user.organizationId, session.user.id, body.posts);
  await audit({
    organizationId: session.user.organizationId,
    userId: session.user.id,
    action: "post.drafts_created",
    entityType: "post",
    metadata: { count: posts.length, ids: posts.map((p) => p.id) },
    ipAddress: meta.ip,
    userAgent: meta.userAgent,
  });
  return json({ posts }, 201);
});
