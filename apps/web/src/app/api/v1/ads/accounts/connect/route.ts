import { cookies } from "next/headers";
import { prisma } from "@aimh/database";
import { ADS_SCOPES, createGraphClient, liveConfigProblems, metaConfigFromEnv } from "@aimh/meta";
import { connectAdAccountSchema } from "@aimh/shared";
import { apiHandler, errors, json } from "@/lib/api";
import { auditAds } from "@/lib/ads-audit";
import { META_OAUTH_COOKIE } from "@/lib/auth/constants";
import { env } from "@/lib/env";
import { connectMockAdAccount } from "@/lib/services/ads";
import { createOAuthFlow, OAUTH_STATE_TTL_SECONDS } from "@/lib/services/meta-oauth";

/**
 * Connects ad accounts for a brand. Mock mode adds a simulated account;
 * live mode returns Meta's consent dialog URL with the ads scopes only.
 */
export const POST = apiHandler(
  { permission: "ads:manage", body: connectAdAccountSchema, rateLimit: { key: "ads-connect", limit: 10 } },
  async ({ session, body, meta }) => {
    const orgId = session.user.organizationId;
    const brand = await prisma.brand.findFirst({ where: { id: body.brandId, organizationId: orgId, isActive: true }, select: { id: true } });
    if (!brand) throw errors.notFound("Brand not found");
    const cfg = metaConfigFromEnv();
    if (cfg.mode === "mock") {
      const result = await connectMockAdAccount(orgId, brand.id);
      await auditAds(session, meta, "ad_account.connected", "ad_account", result.accountId, { mode: "mock" });
      return json(result);
    }
    const problems = liveConfigProblems(cfg);
    if (problems.length > 0) throw errors.badRequest(`Live Meta mode is not configured: ${problems.join(", ")}. See docs/meta-api-setup.md.`);
    const { flow, cookieValue } = createOAuthFlow({ organizationId: orgId, userId: session.user.id, brandId: brand.id, purpose: "ads" });
    (await cookies()).set(META_OAUTH_COOKIE, cookieValue, { httpOnly: true, sameSite: "lax", secure: env.isProd, path: "/api/v1/meta", maxAge: OAUTH_STATE_TTL_SECONDS });
    return json({ mode: "live", redirectUrl: createGraphClient(cfg).buildAuthorizationUrl(flow.state, ADS_SCOPES) });
  },
);
