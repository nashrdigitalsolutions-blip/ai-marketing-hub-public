import type { PrismaClient } from "@aimh/database";
import type { SupportKnowledge, SupportProduct } from "@aimh/ai";

const MAIN_LOCATION = "main";

/**
 * Everything an AI agent may know about one brand: profile, policies, live
 * product prices and stock, and active knowledge entries. Returns both the
 * text block given to the model and structured data for the simulated agent
 * and claim checks. Returns null when the brand is not in the organization.
 */
export async function loadBrandKnowledge(db: PrismaClient, organizationId: string, brandId: string): Promise<SupportKnowledge | null> {
  const brand = await db.brand.findFirst({ where: { id: brandId, organizationId } });
  if (!brand) return null;
  const [rawProducts, knowledge] = await Promise.all([
    db.product.findMany({ where: { organizationId, brandId, isActive: true }, include: { inventory: true }, orderBy: [{ name: "asc" }] }),
    db.brandKnowledge.findMany({ where: { organizationId, brandId, isActive: true }, orderBy: [{ type: "asc" }, { title: "asc" }] }),
  ]);

  const products = rawProducts.map((p) => {
    const quantity = p.inventory.reduce((sum, i) => sum + i.quantity, 0);
    const threshold = p.inventory.find((i) => i.location === MAIN_LOCATION)?.lowStockThreshold ?? 5;
    const stockState: SupportProduct["stockState"] = quantity === 0 ? "out" : quantity <= threshold ? "low" : "ok";
    return {
      name: p.name,
      sku: p.sku,
      price: Number(p.price),
      currency: p.currency,
      stockState,
      stockQuantity: quantity,
      description: p.description,
      url: p.productUrl,
    };
  });

  const lines: string[] = [`# Brand: ${brand.name}`];
  const profile: [string, string | null][] = [
    ["Industry", brand.industry],
    ["Website", brand.website],
    ["About", brand.description],
    ["Voice", brand.voice],
    ["Target audience", brand.targetAudience],
    ["Contact email", brand.contactEmail],
    ["Contact phone", brand.contactPhone],
    ["Address", brand.address],
  ];
  for (const [k, v] of profile) if (v) lines.push(`${k}: ${v}`);

  lines.push("", "## Policies");
  lines.push(`Shipping: ${brand.shippingPolicy ?? "Not provided — do not state a shipping policy."}`);
  lines.push(`Returns: ${brand.returnPolicy ?? "Not provided — do not state a return policy."}`);

  lines.push("", "## Products (live price and stock)");
  if (products.length === 0) lines.push("No products listed — do not quote any prices.");
  for (const p of products) {
    const stock = p.stockState === "out" ? "out of stock" : p.stockState === "low" ? `low stock (${p.stockQuantity} left)` : "in stock";
    lines.push(`- ${p.name} (SKU ${p.sku}): ${p.currency} ${p.price.toFixed(2)}, ${stock}${p.url ? `, link ${p.url}` : ""}`);
  }

  if (knowledge.length > 0) {
    lines.push("", "## Knowledge");
    for (const k of knowledge) lines.push(`- [${k.type}] ${k.title}: ${k.content}`);
  }

  return {
    brandName: brand.name,
    grounding: lines.join("\n"),
    products,
    faqs: knowledge.filter((k) => k.type === "FAQ" || k.type === "POLICY" || k.type === "PRODUCT_INFO").map((k) => ({ title: k.title, content: k.content })),
    shippingPolicy: brand.shippingPolicy,
    returnPolicy: brand.returnPolicy,
  };
}
