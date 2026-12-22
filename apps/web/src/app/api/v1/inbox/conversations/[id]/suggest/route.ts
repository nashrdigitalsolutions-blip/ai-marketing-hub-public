import { apiHandler, json } from "@/lib/api";
import { suggestReply } from "@/lib/services/inbox";

/** Drafts a grounded reply for the team member to review; nothing is sent. */
export const POST = apiHandler({ permission: "inbox:reply", rateLimit: { key: "ai-suggest", limit: 30 } }, async ({ session, params }) => {
  return json({ suggestion: await suggestReply(session.user.organizationId, params.id!) });
});
