import { metaConfigFromEnv } from "@aimh/meta";
import { apiHandler, json } from "@/lib/api";
import { audit } from "@/lib/audit";
import { checkAccountHealth } from "@/lib/services/social-accounts";

/** Re-validates one account's token with Meta (or the mock) and updates its status. */
export const POST = apiHandler(
  { permission: "social:read", rateLimit: { key: "social-check", limit: 30 } },
  async ({ session, params, meta }) => {
    const result = await checkAccountHealth(session.user.organizationId, params.id!, metaConfigFromEnv());
    if (!result.ok) {
      await audit({
        organizationId: session.user.organizationId,
        userId: session.user.id,
        action: "social_account.health_check_failed",
        entityType: "social_account",
        entityId: result.account.id,
        metadata: { message: result.message ?? null },
        ipAddress: meta.ip,
        userAgent: meta.userAgent,
      });
    }
    return json(result);
  },
);
