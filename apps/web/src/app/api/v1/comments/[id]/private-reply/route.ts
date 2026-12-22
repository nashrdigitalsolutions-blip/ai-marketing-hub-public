import { privateReplySchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { auditInbox } from "@/lib/inbox-audit";
import { sendPrivateReply } from "@/lib/services/comments";

/** Meta's single private reply to a comment. Sent by a person, one comment at a time. */
export const POST = apiHandler(
  { permission: "inbox:reply", body: privateReplySchema, rateLimit: { key: "comment-private-reply", limit: 30 } },
  async ({ session, params, body, meta }) => {
    const result = await sendPrivateReply(session.user.organizationId, session.user.id, params.id!, body.text);
    await auditInbox(session, meta, "comment.private_reply_sent", "message", params.id!, { replyId: result.replyId, simulated: result.simulated });
    return json(result);
  },
);
