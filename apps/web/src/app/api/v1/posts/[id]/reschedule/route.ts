import { hasPermission, reschedulePostSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { auditPost } from "@/lib/post-audit";
import { reschedulePost } from "@/lib/services/posts";

/** Drag-and-drop move. Moving scheduled posts needs content:publish; drafts only need content:write. */
export const POST = apiHandler({ permission: "content:write", body: reschedulePostSchema }, async ({ session, params, body, meta }) => {
  const post = await reschedulePost(session.user.organizationId, params.id!, body.scheduledAt, hasPermission(session.user.role, "content:publish"));
  await auditPost(session, meta, "post.rescheduled", params.id!, { scheduledAt: body.scheduledAt });
  return json({ post });
});
