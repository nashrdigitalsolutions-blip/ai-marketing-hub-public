import { cookies } from "next/headers";
import { prisma } from "@aimh/database";
import { createGraphClient, liveConfigProblems, metaConfigFromEnv } from "@aimh/meta";
import { metaConnectSchema } from "@aimh/shared";
import { apiHandler, errors, json } from "@/lib/api";
import { audit } from "@/lib/audit";
import { META_OAUTH_COOKIE } from "@/lib/auth/constants";
import { env } from "@/lib/env";
import { createOAuthFlow, OAUTH_STATE_TTL_SECONDS } from "@/lib/services/meta-oauth";
import { connectMock, getAccount } from "@/lib/services/social-accounts";

/**
 * Starts a connection for a brand. Mock mode connects simulated accounts
 * immediately; live mode returns the URL of Meta's official consent dialog.
 * Users never enter Instagram or Facebook passwords in this app.
 */
export const POST = apiHandler(
  { permission: "social:connect", body: metaConnectSchema, rateLimit: { key: "meta-connect", limit: 10 } },
  async ({ session, body, meta }) => {
    const orgId = session.user.organizationId;
    const brand = await prisma.brand.findFirst({ where: { id: body.brandId, organizationId: orgId, isActive: true }, select: { id: true, name: true } });
    if (!brand) throw errors.notFound("Brand not found");
    if (body.accountId) {
      const account = await getAccount(orgId, body.accountId);
      if (account.brandId !== brand.id) throw errors.badRequest("That account belongs to a different brand");
    }

    const cfg = metaConfigFromEnv();
    if (cfg.mode === "mock") {
      const result = await connectMock(orgId, brand.id, body.accountId);
      await audit({
        organizationId: orgId,
        userId: session.user.id,
        action: body.accountId ? "social_account.reconnected" : "social_account.connected",
        entityType: "brand",
        entityId: brand.id,
        metadata: { mode: "mock", accounts: result.connected.map((a) => `${a.platform}:${a.name}`), skipped: result.skipped.length },
        ipAddress: meta.ip,
        userAgent: meta.userAgent,
      });
      return json({ mode: "mock", ...result });
    }

    const problems = liveConfigProblems(cfg);
    if (problems.length > 0) {
      throw errors.badRequest(`Live Meta mode is not configured: ${problems.join(", ")}. See docs/meta-api-setup.md.`);
    }
    const { flow, cookieValue } = createOAuthFlow({ organizationId: orgId, userId: session.user.id, brandId: brand.id, accountId: body.accountId });
    (await cookies()).set(META_OAUTH_COOKIE, cookieValue, {
      httpOnly: true,
      sameSite: "lax", // must survive the top-level redirect back from facebook.com
      secure: env.isProd,
      path: "/api/v1/meta",
      maxAge: OAUTH_STATE_TTL_SECONDS,
    });
    return json({ mode: "live", redirectUrl: createGraphClient(cfg).buildAuthorizationUrl(flow.state) });
  },
);
