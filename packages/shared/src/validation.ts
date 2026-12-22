import { z } from "zod";
import { ROLES } from "./rbac";

const password = z
  .string()
  .min(10, "Password must be at least 10 characters")
  .max(128, "Password is too long")
  .regex(/[a-z]/, "Password must contain a lowercase letter")
  .regex(/[A-Z]/, "Password must contain an uppercase letter")
  .regex(/[0-9]/, "Password must contain a number");

const email = z.string().trim().toLowerCase().email("Enter a valid email address").max(254);

export const loginSchema = z.object({
  email,
  password: z.string().min(1, "Password is required").max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const registerSchema = z.object({
  organizationName: z.string().trim().min(2, "Organization name is too short").max(80),
  name: z.string().trim().min(2, "Name is too short").max(80),
  email,
  password,
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const createUserSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email,
  password,
  role: z.enum(ROLES).refine((r) => r !== "OWNER", "The owner role cannot be assigned"),
});
export type CreateUserInput = z.infer<typeof createUserSchema>;

export const updateUserSchema = z
  .object({
    role: z.enum(ROLES).optional(),
    status: z.enum(["ACTIVE", "DISABLED"]).optional(),
    name: z.string().trim().min(2).max(80).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const updateOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  timezone: z.string().trim().min(2).max(64).optional(),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "Use a 3-letter ISO currency code")
    .optional(),
  adSpendDailyLimit: z.coerce.number().min(0).max(100_000_000).optional(),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: password,
});

export const selectContextSchema = z.object({
  brandId: z.string().min(1).max(64).nullable().optional(),
  socialAccountId: z.string().min(1).max(64).nullable().optional(),
});

export { password as passwordSchema };

// ───────────────────────────── Brands & knowledge ─────────────────────────────

export const BRAND_LANGUAGES = ["en", "ur", "roman-ur"] as const;
export const BRAND_LANGUAGE_LABELS: Record<(typeof BRAND_LANGUAGES)[number], string> = {
  en: "English",
  ur: "Urdu",
  "roman-ur": "Roman Urdu",
};
export const KNOWLEDGE_TYPES = ["FAQ", "POLICY", "PRODUCT_INFO", "VOICE_GUIDE", "OTHER"] as const;

/** Optional free text: blank becomes null so fields can be cleared. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Must be ${max} characters or fewer`)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();

const optionalUrl = z
  .string()
  .trim()
  .max(500)
  .transform((v) => (v === "" ? null : v))
  .nullable()
  .optional()
  .refine((v) => v == null || /^https?:\/\/[^\s]+$/i.test(v), "Enter a full URL starting with https://");

const hexColor = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, "Use a hex colour like #4F46E5")
  .transform((v) => v.toUpperCase());

const brandFields = {
  name: z.string().trim().min(2, "Brand name is too short").max(80),
  logoUrl: optionalUrl,
  website: optionalUrl,
  description: optionalText(2000),
  industry: optionalText(80),
  primaryColor: hexColor.optional(),
  secondaryColor: hexColor.optional(),
  accentColor: hexColor.optional(),
  voice: optionalText(2000),
  targetAudience: optionalText(1000),
  shippingPolicy: optionalText(5000),
  returnPolicy: optionalText(5000),
  contactEmail: z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional()
    .refine((v) => v == null || z.string().email().safeParse(v).success, "Enter a valid email address"),
  contactPhone: optionalText(40),
  address: optionalText(300),
  defaultLanguage: z.enum(BRAND_LANGUAGES).optional(),
};

export const createBrandSchema = z.object(brandFields);
export type CreateBrandInput = z.infer<typeof createBrandSchema>;

export const updateBrandSchema = z
  .object({ ...brandFields, name: brandFields.name.optional(), isActive: z.boolean().optional() })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export type UpdateBrandInput = z.infer<typeof updateBrandSchema>;

const productFields = {
  name: z.string().trim().min(2, "Product name is too short").max(120),
  sku: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9_-]{0,39}$/, "SKU may use letters, numbers, - and _ (max 40)"),
  description: optionalText(2000),
  price: z.coerce
    .number({ invalid_type_error: "Price must be a number" })
    .min(0, "Price cannot be negative")
    .max(1_000_000_000)
    .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, "Use at most 2 decimals"),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "Use a 3-letter ISO currency code")
    .optional(),
  productUrl: optionalUrl,
  imageUrl: optionalUrl,
  isActive: z.boolean().optional(),
  stockQuantity: z.coerce.number().int("Stock must be a whole number").min(0, "Stock cannot be negative").max(10_000_000).optional(),
  lowStockThreshold: z.coerce.number().int().min(0).max(1_000_000).optional(),
};

export const createProductSchema = z.object(productFields);
export type CreateProductInput = z.infer<typeof createProductSchema>;

export const updateProductSchema = z
  .object({ ...productFields, name: productFields.name.optional(), sku: productFields.sku.optional(), price: productFields.price.optional() })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export type UpdateProductInput = z.infer<typeof updateProductSchema>;

const knowledgeFields = {
  type: z.enum(KNOWLEDGE_TYPES),
  title: z.string().trim().min(2, "Title is too short").max(200),
  content: z.string().trim().min(1, "Content is required").max(5000),
  tags: z.array(z.string().trim().toLowerCase().min(1).max(30)).max(10).optional(),
  isActive: z.boolean().optional(),
};

export const createKnowledgeSchema = z.object(knowledgeFields);
export type CreateKnowledgeInput = z.infer<typeof createKnowledgeSchema>;

export const updateKnowledgeSchema = z
  .object({
    type: knowledgeFields.type.optional(),
    title: knowledgeFields.title.optional(),
    content: knowledgeFields.content.optional(),
    tags: knowledgeFields.tags,
    isActive: knowledgeFields.isActive,
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

// ───────────────────────────── Social accounts ─────────────────────────────

export const updateSocialAccountSchema = z.object({ publishEnabled: z.boolean() });

export const metaConnectSchema = z.object({
  brandId: z.string().min(1, "Choose a brand").max(64),
  /** Set when reconnecting an existing account. */
  accountId: z.string().min(1).max(64).optional(),
});
