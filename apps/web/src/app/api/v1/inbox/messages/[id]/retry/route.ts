import { apiHandler, json } from "@/lib/api";
import { auditInbox } from "@/lib/inbox-audit";
import { retryReply } from "@/lib/services/inbox";

export const POST = apiHandler({ permission: "inbox:reply", rateLimit: { key: "inbox-reply", limit: 60 } }, async ({ session, params, meta }) => {
  const result = await retryReply(session.user.organizationId, params.id!);
  await auditInbox(session, meta, "message.retried", "message", params.id!, { status: result.status });
  return json(result);
});
