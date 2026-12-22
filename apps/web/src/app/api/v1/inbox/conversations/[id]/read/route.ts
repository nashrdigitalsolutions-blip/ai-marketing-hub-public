import { apiHandler, json } from "@/lib/api";
import { markRead } from "@/lib/services/inbox";

export const POST = apiHandler({ permission: "inbox:read" }, async ({ session, params }) => {
  await markRead(session.user.organizationId, params.id!);
  return json({ ok: true });
});
