import { prisma } from "@aimh/database";
import { apiHandler, errors, json } from "@/lib/api";
import { listAccounts } from "@/lib/services/social-accounts";

export const GET = apiHandler({ permission: "social:read" }, async ({ session, req }) => {
  const brandId = req.nextUrl.searchParams.get("brandId");
  if (brandId) {
    const brand = await prisma.brand.findFirst({ where: { id: brandId, organizationId: session.user.organizationId }, select: { id: true } });
    if (!brand) throw errors.notFound("Brand not found");
  }
  return json({ accounts: await listAccounts(session.user.organizationId, { brandId }) });
});
