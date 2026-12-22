import type { Metadata } from "next";
import { hasPermission } from "@aimh/shared";
import { requireUser } from "@/lib/auth/session";
import { buildBrandGroundingContext, listBrands, listKnowledge, listProducts } from "@/lib/services/brands";
import { getWorkspace } from "@/lib/workspace";
import { KnowledgeClient } from "./knowledge-client";

export const metadata: Metadata = { title: "Brand Knowledge" };

export default async function KnowledgePage({ searchParams }: { searchParams: Promise<{ brand?: string; tab?: string }> }) {
  const session = await requireUser("brand:read");
  const orgId = session.user.organizationId;
  const [brands, ws, sp] = await Promise.all([listBrands(orgId, { includeArchived: true }), getWorkspace(orgId), searchParams]);
  const canEdit = hasPermission(session.user.role, "brand:write");

  // Selected brand: ?brand= (validated against this org's brands), then the top-nav brand, then the first active brand.
  const brand =
    brands.find((b) => b.id === sp.brand) ?? brands.find((b) => b.id === ws.selectedBrand?.id) ?? brands.find((b) => b.isActive) ?? brands[0] ?? null;

  if (!brand) {
    return <KnowledgeClient brands={[]} brand={null} products={[]} knowledge={[]} grounding="" canEdit={canEdit} defaultCurrency={session.user.currency} initialTab="profile" />;
  }

  const [products, knowledge, grounding] = await Promise.all([
    listProducts(orgId, brand.id, { includeArchived: true }),
    listKnowledge(orgId, brand.id),
    buildBrandGroundingContext(orgId, brand.id),
  ]);

  return (
    <KnowledgeClient
      key={brand.id}
      brands={brands.map((b) => ({ id: b.id, name: b.name, primaryColor: b.primaryColor, isActive: b.isActive, productCount: b.productCount, accountCount: b.accountCount }))}
      brand={{
        id: brand.id,
        name: brand.name,
        isActive: brand.isActive,
        logoUrl: brand.logoUrl,
        website: brand.website,
        description: brand.description,
        industry: brand.industry,
        primaryColor: brand.primaryColor,
        secondaryColor: brand.secondaryColor,
        accentColor: brand.accentColor,
        voice: brand.voice,
        targetAudience: brand.targetAudience,
        shippingPolicy: brand.shippingPolicy,
        returnPolicy: brand.returnPolicy,
        contactEmail: brand.contactEmail,
        contactPhone: brand.contactPhone,
        address: brand.address,
        defaultLanguage: brand.defaultLanguage,
      }}
      products={products}
      knowledge={knowledge.map((k) => ({ id: k.id, type: k.type, title: k.title, content: k.content, tags: k.tags, isActive: k.isActive, updatedAt: k.updatedAt.toISOString() }))}
      grounding={grounding}
      canEdit={canEdit}
      defaultCurrency={session.user.currency}
      initialTab={["profile", "products", "faqs", "ai"].includes(sp.tab ?? "") ? sp.tab! : "profile"}
    />
  );
}
