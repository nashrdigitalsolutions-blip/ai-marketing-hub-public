import "server-only";
import { Prisma, prisma, type AgentType } from "@aimh/database";
import { loadBrandKnowledge } from "@aimh/inbox";
import { slugify } from "@aimh/shared";
import type {
  CreateBrandInput,
  CreateKnowledgeInput,
  CreateProductInput,
  UpdateBrandInput,
  UpdateProductInput,
} from "@aimh/shared";
import { errors } from "../errors";

/**
 * Brand, product and knowledge operations. Every function takes the caller's
 * organization id and scopes every read and write to it, so a record id from
 * another tenant always behaves as "not found".
 */

const AGENT_TYPES: AgentType[] = ["CONTENT", "SUPPORT", "SALES", "LEAD", "COMMENT", "ADS", "ANALYTICS"];

/** URL-safe brand slug ("Chai & Co" → "chai-and-co"). */
export function brandSlug(name: string): string {
  return slugify(name.replace(/&/g, " and ")) || "brand";
}

async function uniqueSlug(organizationId: string, name: string, excludeId?: string): Promise<string> {
  const base = brandSlug(name);
  const taken = new Set(
    (
      await prisma.brand.findMany({
        where: { organizationId, slug: { startsWith: base }, ...(excludeId ? { id: { not: excludeId } } : {}) },
        select: { slug: true },
      })
    ).map((b) => b.slug),
  );
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

// ───────────────────────────── Brands ─────────────────────────────

export async function listBrands(organizationId: string, opts: { includeArchived?: boolean } = {}) {
  const brands = await prisma.brand.findMany({
    where: { organizationId, ...(opts.includeArchived ? {} : { isActive: true }) },
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
    include: {
      _count: {
        select: {
          products: { where: { isActive: true } },
          knowledge: { where: { isActive: true } },
          socialAccounts: { where: { status: { not: "DISCONNECTED" } } },
        },
      },
    },
  });
  return brands.map(({ _count, ...b }) => ({
    ...b,
    productCount: _count.products,
    knowledgeCount: _count.knowledge,
    accountCount: _count.socialAccounts,
  }));
}

export async function getBrand(organizationId: string, brandId: string) {
  const brand = await prisma.brand.findFirst({ where: { id: brandId, organizationId } });
  if (!brand) throw errors.notFound("Brand not found");
  return brand;
}

export async function createBrand(organizationId: string, input: CreateBrandInput) {
  const slug = await uniqueSlug(organizationId, input.name);
  return prisma.$transaction(async (tx) => {
    const brand = await tx.brand.create({ data: { ...input, organizationId, slug } });
    // Every brand gets its own agent settings: approvals on, auto-execution off.
    await tx.aiAgentSetting.createMany({
      data: AGENT_TYPES.map((agentType) => ({
        organizationId,
        brandId: brand.id,
        agentType,
        autoExecute: false,
        requireApproval: true,
      })),
    });
    return brand;
  });
}

export async function updateBrand(organizationId: string, brandId: string, input: UpdateBrandInput) {
  const existing = await getBrand(organizationId, brandId);
  const data: Prisma.BrandUpdateInput = { ...input };
  if (input.name && input.name !== existing.name) data.slug = await uniqueSlug(organizationId, input.name, brandId);
  if (input.isActive === false) {
    const others = await prisma.brand.count({ where: { organizationId, isActive: true, id: { not: brandId } } });
    if (others === 0) throw errors.badRequest("You cannot archive your only active brand");
  }
  return prisma.brand.update({ where: { id: existing.id }, data });
}

// ───────────────────────────── Products ─────────────────────────────

const MAIN_LOCATION = "main";

function toProductDto(p: Prisma.ProductGetPayload<{ include: { inventory: true } }>) {
  const quantity = p.inventory.reduce((sum, i) => sum + i.quantity, 0);
  const main = p.inventory.find((i) => i.location === MAIN_LOCATION);
  const lowStockThreshold = main?.lowStockThreshold ?? 5;
  return {
    id: p.id,
    brandId: p.brandId,
    name: p.name,
    sku: p.sku,
    description: p.description,
    price: Number(p.price),
    currency: p.currency,
    productUrl: p.productUrl,
    imageUrl: p.imageUrl,
    isActive: p.isActive,
    stockQuantity: quantity,
    lowStockThreshold,
    stockState: quantity === 0 ? ("out" as const) : quantity <= lowStockThreshold ? ("low" as const) : ("ok" as const),
    updatedAt: p.updatedAt.toISOString(),
  };
}
export type ProductDto = ReturnType<typeof toProductDto>;

export async function listProducts(organizationId: string, brandId: string, opts: { includeArchived?: boolean } = {}) {
  await getBrand(organizationId, brandId);
  const products = await prisma.product.findMany({
    where: { organizationId, brandId, ...(opts.includeArchived ? {} : { isActive: true }) },
    include: { inventory: true },
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
  });
  return products.map(toProductDto);
}

async function getProduct(organizationId: string, productId: string) {
  const product = await prisma.product.findFirst({ where: { id: productId, organizationId }, include: { inventory: true } });
  if (!product) throw errors.notFound("Product not found");
  return product;
}

/** SKUs are case-insensitive: "mug-1" and "MUG-1" are the same product. */
function normalizeSku(sku: string) {
  return sku.trim().toUpperCase();
}

function isUniqueViolation(err: unknown) {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

export async function createProduct(organizationId: string, brandId: string, input: CreateProductInput, defaultCurrency: string) {
  await getBrand(organizationId, brandId);
  const { stockQuantity, lowStockThreshold, ...rest } = input;
  const fields = { ...rest, sku: normalizeSku(rest.sku) };
  try {
    const product = await prisma.product.create({
      data: {
        ...fields,
        price: new Prisma.Decimal(fields.price.toFixed(2)),
        currency: fields.currency ?? defaultCurrency,
        organizationId,
        brandId,
        inventory: {
          create: { organizationId, location: MAIN_LOCATION, quantity: stockQuantity ?? 0, lowStockThreshold: lowStockThreshold ?? 5 },
        },
      },
      include: { inventory: true },
    });
    return toProductDto(product);
  } catch (err) {
    if (isUniqueViolation(err)) throw errors.conflict(`SKU ${fields.sku} already exists for this brand`);
    throw err;
  }
}

export async function updateProduct(organizationId: string, productId: string, input: UpdateProductInput) {
  const existing = await getProduct(organizationId, productId);
  const { stockQuantity, lowStockThreshold, price, ...rest } = input;
  const fields = { ...rest, ...(rest.sku !== undefined ? { sku: normalizeSku(rest.sku) } : {}) };
  try {
    await prisma.$transaction(async (tx) => {
      await tx.product.update({
        where: { id: existing.id },
        data: { ...fields, ...(price !== undefined ? { price: new Prisma.Decimal(price.toFixed(2)) } : {}) },
      });
      if (stockQuantity !== undefined || lowStockThreshold !== undefined) {
        await tx.productInventory.upsert({
          where: { productId_location: { productId: existing.id, location: MAIN_LOCATION } },
          create: {
            organizationId,
            productId: existing.id,
            location: MAIN_LOCATION,
            quantity: stockQuantity ?? 0,
            lowStockThreshold: lowStockThreshold ?? 5,
          },
          update: {
            ...(stockQuantity !== undefined ? { quantity: stockQuantity } : {}),
            ...(lowStockThreshold !== undefined ? { lowStockThreshold } : {}),
          },
        });
      }
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw errors.conflict(`SKU ${fields.sku} already exists for this brand`);
    throw err;
  }
  return { before: toProductDto(existing), after: toProductDto(await getProduct(organizationId, productId)) };
}

// ───────────────────────────── Knowledge ─────────────────────────────

export async function listKnowledge(organizationId: string, brandId: string) {
  await getBrand(organizationId, brandId);
  return prisma.brandKnowledge.findMany({
    where: { organizationId, brandId },
    orderBy: [{ type: "asc" }, { title: "asc" }],
  });
}

export async function createKnowledge(organizationId: string, brandId: string, input: CreateKnowledgeInput) {
  await getBrand(organizationId, brandId);
  return prisma.brandKnowledge.create({ data: { ...input, tags: input.tags ?? [], organizationId, brandId } });
}

export async function getKnowledge(organizationId: string, id: string) {
  const entry = await prisma.brandKnowledge.findFirst({ where: { id, organizationId } });
  if (!entry) throw errors.notFound("Knowledge entry not found");
  return entry;
}

// ───────────────────────────── AI grounding ─────────────────────────────

/**
 * The facts an AI agent may use for one brand: profile, policies, active
 * products with live price and stock, and active knowledge entries. Agents
 * receive only this, so they cannot see another brand's data or invent facts.
 */
export async function buildBrandGroundingContext(organizationId: string, brandId: string): Promise<string> {
  await getBrand(organizationId, brandId);
  const knowledge = await loadBrandKnowledge(prisma, organizationId, brandId);
  if (!knowledge) throw errors.notFound("Brand not found");
  return knowledge.grounding;
}
