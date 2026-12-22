import { approveReplySchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { auditInbox } from "@/lib/inbox-audit";
import { approveReply } from "@/lib/services/inbox";

/** Approves an AI draft (optionally edited) and sends it. */
export const POST = apiHandler(
  { permission: "inbox:reply", body: approveReplySchema, rateLimit: { key: "inbox-reply", limit: 60 } },
  async ({ session, params, body, meta }) => {
    const result = await approveReply(session.user.organizationId, session.user.id, params.id!, body.text);
    await auditInbox(session, meta, "ai_reply.approved", "message", params.id!, { status: result.status, edited: body.text !== undefined });
    return json(result);
  },
);
