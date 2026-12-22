import { prisma } from "@aimh/database";
import { apiHandler, errors, json } from "@/lib/api";
import { getDashboardData } from "@/lib/dashboard";
import { getWorkspace } from "@/lib/workspace";

/**
 * GET /api/v1/dashboard?brandId=&accountId=&days=30
 * Falls back to the brand/account selected in the top navigation.
 */
export const GET = apiHandler({ permission: "dashboard:read" }, async ({ session, req }) => {
  const orgId = session.user.organizationId;
  const sp = req.nextUrl.searchParams;
  const days = Math.min(90, Math.max(7, Number(sp.get("days")) || 30));

  let brandId = sp.get("brandId");
  let accountId = sp.get("accountId");
  if (brandId === null && accountId === null) {
    const ws = await getWorkspace(orgId);
    brandId = ws.selectedBrand?.id ?? null;
    accountId = ws.selectedAccount?.id ?? null;
  }
  if (brandId && !(await prisma.brand.findFirst({ where: { id: brandId, organizationId: orgId }, select: { id: true } }))) {
    throw errors.notFound("Brand not found");
  }
  if (accountId && !(await prisma.socialAccount.findFirst({ where: { id: accountId, organizationId: orgId }, select: { id: true } }))) {
    throw errors.notFound("Social account not found");
  }

  const data = await getDashboardData({ organizationId: orgId, brandId: brandId || null, socialAccountId: accountId || null, days });
  return json(data);
});
