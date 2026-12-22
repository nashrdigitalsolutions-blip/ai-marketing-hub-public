import { createBrandSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { audit } from "@/lib/audit";
import { createBrand, listBrands } from "@/lib/services/brands";

export const GET = apiHandler({ permission: "brand:read" }, async ({ session, req }) => {
  const includeArchived = req.nextUrl.searchParams.get("includeArchived") === "1";
  return json({ brands: await listBrands(session.user.organizationId, { includeArchived }) });
});

export const POST = apiHandler({ permission: "brand:write", body: createBrandSchema }, async ({ session, body, meta }) => {
  const brand = await createBrand(session.user.organizationId, body);
  await audit({
    organizationId: session.user.organizationId,
    userId: session.user.id,
    action: "brand.created",
    entityType: "brand",
    entityId: brand.id,
    metadata: { name: brand.name },
    ipAddress: meta.ip,
    userAgent: meta.userAgent,
  });
  return json({ brand }, 201);
});
