import { sendReplySchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { auditInbox } from "@/lib/inbox-audit";
import { sendHumanReply } from "@/lib/services/inbox";

/** A team member's reply, sent through Meta (or the Mock Social API). */
export const POST = apiHandler(
  { permission: "inbox:reply", body: sendReplySchema, rateLimit: { key: "inbox-reply", limit: 60 } },
  async ({ session, params, body, meta }) => {
    const result = await sendHumanReply(session.user.organizationId, session.user.id, params.id!, body);
    await auditInbox(session, meta, "message.sent", "conversation", params.id!, { messageId: result.messageId, status: result.status, fromDraft: Boolean(body.fromDraftId) });
    return json(result);
  },
);
