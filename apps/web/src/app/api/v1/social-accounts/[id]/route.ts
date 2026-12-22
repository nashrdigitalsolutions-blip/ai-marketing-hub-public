import { updateSocialAccountSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { audit } from "@/lib/audit";
import { disconnectAccount, setPublishEnabled } from "@/lib/services/social-accounts";

/** Include or exclude an account from the default multi-account publishing selection. */
export const PATCH = apiHandler({ permission: "content:publish", body: updateSocialAccountSchema }, async ({ session, params, body, meta }) => {
  const account = await setPublishEnabled(session.user.organizationId, params.id!, body.publishEnabled);
  await audit({
    organizationId: session.user.organizationId,
    userId: session.user.id,
    action: body.publishEnabled ? "social_account.publishing_enabled" : "social_account.publishing_disabled",
    entityType: "social_account",
    entityId: account.id,
    ipAddress: meta.ip,
    userAgent: meta.userAgent,
  });
  return json({ account });
});

/** Disconnect: the stored token is deleted. History (posts, conversations) is kept. */
export const DELETE = apiHandler({ permission: "social:connect" }, async ({ session, params, meta }) => {
  const account = await disconnectAccount(session.user.organizationId, params.id!);
  await audit({
    organizationId: session.user.organizationId,
    userId: session.user.id,
    action: "social_account.disconnected",
    entityType: "social_account",
    entityId: account.id,
    metadata: { platform: account.platform, name: account.name, isMock: account.isMock },
    ipAddress: meta.ip,
    userAgent: meta.userAgent,
  });
  return json({ account });
});
