import { createProductSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { audit } from "@/lib/audit";
import { createProduct, listProducts } from "@/lib/services/brands";

export const GET = apiHandler({ permission: "brand:read" }, async ({ session, params, req }) => {
  const includeArchived = req.nextUrl.searchParams.get("includeArchived") === "1";
  return json({ products: await listProducts(session.user.organizationId, params.id!, { includeArchived }) });
});

export const POST = apiHandler({ permission: "brand:write", body: createProductSchema }, async ({ session, params, body, meta }) => {
  const product = await createProduct(session.user.organizationId, params.id!, body, session.user.currency);
  await audit({
    organizationId: session.user.organizationId,
    userId: session.user.id,
    action: "product.created",
    entityType: "product",
    entityId: product.id,
    metadata: { brandId: params.id!, sku: product.sku, price: product.price, stock: product.stockQuantity },
    ipAddress: meta.ip,
    userAgent: meta.userAgent,
  });
  return json({ product }, 201);
});
