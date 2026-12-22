import { prisma } from "@aimh/database";
import { metaConfigFromEnv } from "@aimh/meta";
import { apiHandler, json } from "@/lib/api";
import { checkAccountHealth } from "@/lib/services/social-accounts";

/** Checks every connected account in the organization (or one brand). Used by the page and account-health automations. */
export const POST = apiHandler(
  { permission: "social:read", rateLimit: { key: "social-check-all", limit: 6 } },
  async ({ session, req }) => {
    const orgId = session.user.organizationId;
    const brandId = req.nextUrl.searchParams.get("brandId");
    const accounts = await prisma.socialAccount.findMany({
      where: { organizationId: orgId, status: { not: "DISCONNECTED" }, brand: { isActive: true }, ...(brandId ? { brandId } : {}) },
      select: { id: true },
    });
    const cfg = metaConfigFromEnv();
    const results = [];
    for (const a of accounts) results.push(await checkAccountHealth(orgId, a.id, cfg));
    return json({
      checked: results.length,
      healthy: results.filter((r) => r.ok && r.account.tokenStatus === "VALID").length,
      needAttention: results.filter((r) => r.account.needsReconnect).map((r) => ({ id: r.account.id, name: r.account.name, tokenStatus: r.account.tokenStatus, message: r.message ?? null })),
    });
  },
);
