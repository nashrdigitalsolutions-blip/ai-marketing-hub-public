import { updateProductSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { audit } from "@/lib/audit";
import { updateProduct } from "@/lib/services/brands";

export const PATCH = apiHandler({ permission: "brand:write", body: updateProductSchema }, async ({ session, params, body, meta }) => {
  const { before, after } = await updateProduct(session.user.organizationId, params.id!, body);
  // Price and stock changes are what AI agents quote to customers, so they are always audited with before/after values.
  await audit({
    organizationId: session.user.organizationId,
    userId: session.user.id,
    action: body.isActive === false ? "product.archived" : "product.updated",
    entityType: "product",
    entityId: after.id,
    metadata: {
      fields: Object.keys(body),
      ...(before.price !== after.price ? { price: { from: before.price, to: after.price } } : {}),
      ...(before.stockQuantity !== after.stockQuantity ? { stock: { from: before.stockQuantity, to: after.stockQuantity } } : {}),
    },
    ipAddress: meta.ip,
    userAgent: meta.userAgent,
  });
  return json({ product: after });
});

/** Products are archived, not deleted, because posts and opportunities reference them. */
export const DELETE = apiHandler({ permission: "brand:write" }, async ({ session, params, meta }) => {
  const { after } = await updateProduct(session.user.organizationId, params.id!, { isActive: false });
  await audit({
    organizationId: session.user.organizationId,
    userId: session.user.id,
    action: "product.archived",
    entityType: "product",
    entityId: after.id,
    ipAddress: meta.ip,
    userAgent: meta.userAgent,
  });
  return json({ product: after });
});
