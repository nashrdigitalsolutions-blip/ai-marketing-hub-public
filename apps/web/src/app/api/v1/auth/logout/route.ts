import { apiHandler, json } from "@/lib/api";
import { audit } from "@/lib/audit";
import { destroyCurrentSession } from "@/lib/auth/session";

export const POST = apiHandler({ auth: false }, async ({ session, meta }) => {
  await destroyCurrentSession();
  if (session) {
    await audit({
      organizationId: session.user.organizationId,
      userId: session.user.id,
      action: "auth.logout",
      ipAddress: meta.ip,
      userAgent: meta.userAgent,
    });
  }
  return json({ ok: true });
});
