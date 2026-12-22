import { updateBrandSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { audit } from "@/lib/audit";
import { getBrand, updateBrand } from "@/lib/services/brands";

export const GET = apiHandler({ permission: "brand:read" }, async ({ session, params }) => {
  return json({ brand: await getBrand(session.user.organizationId, params.id!) });
});

export const PATCH = apiHandler({ permission: "brand:write", body: updateBrandSchema }, async ({ session, params, body, meta }) => {
  const brand = await updateBrand(session.user.organizationId, params.id!, body);
  const action = body.isActive === false ? "brand.archived" : body.isActive === true ? "brand.restored" : "brand.updated";
  await audit({
    organizationId: session.user.organizationId,
    userId: session.user.id,
    action,
    entityType: "brand",
    entityId: brand.id,
    metadata: { fields: Object.keys(body) },
    ipAddress: meta.ip,
    userAgent: meta.userAgent,
  });
  return json({ brand });
});
