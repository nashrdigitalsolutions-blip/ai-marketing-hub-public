import { rejectReplySchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { auditInbox } from "@/lib/inbox-audit";
import { rejectReply } from "@/lib/services/inbox";

export const POST = apiHandler({ permission: "inbox:reply", body: rejectReplySchema }, async ({ session, params, body, meta }) => {
  const conversation = await rejectReply(session.user.organizationId, session.user.id, params.id!, body.note);
  await auditInbox(session, meta, "ai_reply.rejected", "message", params.id!, { note: body.note ?? null });
  return json({ conversation });
});
