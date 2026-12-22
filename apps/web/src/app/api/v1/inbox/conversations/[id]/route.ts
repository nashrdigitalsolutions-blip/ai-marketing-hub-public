import { updateConversationSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { auditInbox } from "@/lib/inbox-audit";
import { getConversation, updateConversation } from "@/lib/services/inbox";

export const GET = apiHandler({ permission: "inbox:read" }, async ({ session, params }) => {
  return json({ conversation: await getConversation(session.user.organizationId, params.id!) });
});

/** Mode (AI / Human), status, assignee and priority. */
export const PATCH = apiHandler({ permission: "inbox:reply", body: updateConversationSchema }, async ({ session, params, body, meta }) => {
  const conversation = await updateConversation(session.user.organizationId, params.id!, body);
  await auditInbox(session, meta, "conversation.updated", "conversation", params.id!, body);
  return json({ conversation });
});
