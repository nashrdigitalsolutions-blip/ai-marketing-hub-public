import { apiHandler, json } from "@/lib/api";
import { suggestPrivateReply } from "@/lib/services/comments";

/** A grounded draft for the private reply. Nothing is sent. */
export const POST = apiHandler({ permission: "inbox:reply", rateLimit: { key: "comment-suggest", limit: 20 } }, async ({ session, params }) => {
  return json(await suggestPrivateReply(session.user.organizationId, params.id!));
});
