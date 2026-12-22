import { simulateMessageSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { auditInbox } from "@/lib/inbox-audit";
import { simulateIncoming } from "@/lib/services/inbox";

/** Mock Social API: a pretend customer message, handled exactly like a webhook delivery. */
export const POST = apiHandler(
  { permission: "inbox:reply", body: simulateMessageSchema, rateLimit: { key: "inbox-simulate", limit: 30 } },
  async ({ session, body, meta }) => {
    const result = await simulateIncoming(session.user.organizationId, body);
    await auditInbox(session, meta, "inbox.simulated_message", "conversation", result.conversationId, { channel: body.channel, action: result.agent.action ?? null });
    return json(result, { status: 201 });
  },
);
