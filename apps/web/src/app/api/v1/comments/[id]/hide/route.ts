import { hideCommentSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { auditInbox } from "@/lib/inbox-audit";
import { setCommentHidden } from "@/lib/services/comments";

/** Hide or unhide a comment through Meta's moderation API (reversible). */
export const POST = apiHandler(
  { permission: "inbox:reply", body: hideCommentSchema, rateLimit: { key: "comment-hide", limit: 60 } },
  async ({ session, params, body, meta }) => {
    const result = await setCommentHidden(session.user.organizationId, session.user.id, params.id!, body.hidden);
    await auditInbox(session, meta, body.hidden ? "comment.hidden" : "comment.unhidden", "message", params.id!, { simulated: result.simulated });
    return json(result);
  },
);
