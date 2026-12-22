import { z } from "zod";
import { BRAND_LANGUAGES } from "./validation";
import { RECURRENCE_FREQUENCIES } from "./time";

/** What the Content Studio can generate. */
export const GENERATION_KINDS = [
  "CAPTION",
  "PROMO_COPY",
  "PRODUCT_DESCRIPTION",
  "REEL_SCRIPT",
  "CAROUSEL",
  "POST_IDEAS",
  "HASHTAGS",
  "CTA",
  "CONTENT_CALENDAR",
] as const;
export type GenerationKind = (typeof GENERATION_KINDS)[number];

export const GENERATION_KIND_INFO: Record<GenerationKind, { label: string; description: string; contentType: ContentTypeValue }> = {
  CAPTION: { label: "Caption", description: "A ready-to-post caption with hashtags and a CTA", contentType: "POST" },
  PROMO_COPY: { label: "Promotional copy", description: "Persuasive copy for a product or offer", contentType: "POST" },
  PRODUCT_DESCRIPTION: { label: "Product description", description: "A product write-up using catalogue facts only", contentType: "POST" },
  REEL_SCRIPT: { label: "Reel script", description: "Scene-by-scene script with voice-over and on-screen text", contentType: "REEL" },
  CAROUSEL: { label: "Carousel slides", description: "Slide-by-slide copy plus a caption", contentType: "CAROUSEL" },
  POST_IDEAS: { label: "Post ideas", description: "Several angles you can turn into drafts", contentType: "POST" },
  HASHTAGS: { label: "Hashtags", description: "A focused hashtag set", contentType: "POST" },
  CTA: { label: "Calls to action", description: "Short CTA options", contentType: "POST" },
  CONTENT_CALENDAR: { label: "Content calendar", description: "A dated plan of posts you can add as drafts", contentType: "POST" },
};

export const CONTENT_TYPES = ["POST", "REEL", "CAROUSEL", "STORY"] as const;
export type ContentTypeValue = (typeof CONTENT_TYPES)[number];
export const CONTENT_TYPE_LABELS: Record<ContentTypeValue, string> = {
  POST: "Feed post",
  REEL: "Reel",
  CAROUSEL: "Carousel",
  STORY: "Story",
};

export const PLATFORMS = ["INSTAGRAM", "FACEBOOK"] as const;
export type PlatformValue = (typeof PLATFORMS)[number];

export const CAMPAIGN_OBJECTIVES = ["AWARENESS", "ENGAGEMENT", "TRAFFIC", "SALES", "LAUNCH", "EDUCATION", "COMMUNITY"] as const;
export const OBJECTIVE_LABELS: Record<(typeof CAMPAIGN_OBJECTIVES)[number], string> = {
  AWARENESS: "Brand awareness",
  ENGAGEMENT: "Engagement",
  TRAFFIC: "Website / DM traffic",
  SALES: "Sales",
  LAUNCH: "Product launch",
  EDUCATION: "Educate / tips",
  COMMUNITY: "Community & trust",
};

export const CONTENT_TONES = ["brand default", "friendly", "professional", "playful", "luxurious", "urgent", "informative"] as const;

/** Official Meta limits we validate against. */
export const PLATFORM_LIMITS = {
  INSTAGRAM: { captionMax: 2200, hashtagsMax: 30, carouselMin: 2, carouselMax: 10 },
  FACEBOOK: { captionMax: 63206 },
} as const;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

const language = z.enum(BRAND_LANGUAGES);

export const generateContentSchema = z.object({
  brandId: z.string().min(1, "Choose a brand"),
  productId: z.string().min(1).optional().nullable(),
  kind: z.enum(GENERATION_KINDS),
  platforms: z.array(z.enum(PLATFORMS)).min(1, "Choose at least one platform").max(2),
  objective: z.enum(CAMPAIGN_OBJECTIVES).default("ENGAGEMENT"),
  targetAudience: optionalText(300),
  tone: z.string().trim().max(40).default("brand default"),
  language,
  notes: optionalText(1000),
  /** Content calendar length in days. */
  days: z.number().int().min(3).max(31).default(7),
  /** Regenerate: ask for a clearly different version than this caption. */
  previousCaption: optionalText(2500),
});
export type GenerateContentInput = z.infer<typeof generateContentSchema>;

/** Hashtags are stored without "#", unique (case-insensitive). */
export const hashtagsSchema = z
  .array(z.string())
  .max(60)
  .transform((tags, ctx) => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of tags) {
      const t = raw.trim().replace(/^#+/, "");
      if (!t) continue;
      if (!/^[\p{L}\p{N}_]{1,100}$/u.test(t)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Invalid hashtag "${raw.trim()}" (letters, numbers and _ only)` });
        return z.NEVER;
      }
      if (!seen.has(t.toLowerCase())) {
        seen.add(t.toLowerCase());
        out.push(t);
      }
    }
    return out;
  });

const mediaUrl = z
  .string()
  .trim()
  .url("Media must be a full URL")
  .max(2000)
  .refine((u) => u.startsWith("https://"), "Media URLs must use https (Meta fetches them publicly)");

export const slideSchema = z.object({ heading: z.string().max(200), body: z.string().max(1000) });
export const sceneSchema = z.object({
  scene: z.string().max(200),
  visual: z.string().max(500),
  voiceover: z.string().max(800),
  onScreenText: z.string().max(200),
  seconds: z.number().min(0).max(120),
});

export const postExtrasSchema = z
  .object({
    slides: z.array(slideSchema).max(10),
    script: z.array(sceneSchema).max(20),
    productDescription: z.string().max(3000),
    ctaOptions: z.array(z.string().max(200)).max(10),
  })
  .partial();
export type PostExtras = z.infer<typeof postExtrasSchema>;

const postFields = {
  brandId: z.string().min(1, "Choose a brand"),
  productId: z.string().min(1).optional().nullable(),
  title: z.string().trim().min(1, "Title is required").max(140),
  contentType: z.enum(CONTENT_TYPES).default("POST"),
  caption: z.string().trim().max(5000, "Caption is too long").default(""),
  hashtags: hashtagsSchema.default([]),
  mediaUrls: z.array(mediaUrl).max(10, "At most 10 media items").default([]),
  language: language.default("en"),
  tone: optionalText(40),
  objective: z.enum(CAMPAIGN_OBJECTIVES).optional().nullable(),
  cta: optionalText(200),
  targetAudience: optionalText(300),
  platformCaptions: z
    .object({ INSTAGRAM: z.string().trim().max(2200).optional(), FACEBOOK: z.string().trim().max(5000).optional() })
    .default({}),
  extras: postExtrasSchema.default({}),
  aiGenerated: z.boolean().default(false),
  aiSimulated: z.boolean().default(false),
  aiModel: optionalText(80),
  /** Planned date for a draft (no publishing happens until it is approved and scheduled). */
  plannedAt: z.string().datetime({ offset: true }).optional().nullable(),
};

export const createPostSchema = z.object(postFields);
export type CreatePostInput = z.infer<typeof createPostSchema>;

const { brandId: _brandId, ...editable } = postFields;
export const updatePostSchema = z
  .object(editable)
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export type UpdatePostInput = z.infer<typeof updatePostSchema>;

const isoDate = z.string().datetime({ offset: true, message: "Enter a valid date and time" });

export const schedulePostSchema = z.object({
  scheduledAt: isoDate,
  accountIds: z.array(z.string().min(1)).min(1, "Choose at least one account").max(20),
  recurrence: z
    .object({ frequency: z.enum(RECURRENCE_FREQUENCIES), count: z.number().int().min(2).max(12) })
    .optional()
    .nullable(),
});
export type SchedulePostInput = z.infer<typeof schedulePostSchema>;

export const reschedulePostSchema = z.object({ scheduledAt: isoDate });
export const publishNowSchema = z.object({ accountIds: z.array(z.string().min(1)).min(1, "Choose at least one account").max(20) });
export const postDecisionSchema = z.object({ note: optionalText(500) });
export const createDraftsSchema = z.object({ posts: z.array(createPostSchema).min(1).max(31) });

/** The exact text published to a platform: per-platform override (or the main caption) plus hashtags. */
export function composeCaption(
  post: { caption: string; hashtags: string[]; platformCaptions?: unknown },
  platform: PlatformValue,
): string {
  const overrides = (post.platformCaptions ?? {}) as Partial<Record<PlatformValue, string>>;
  const text = (overrides[platform]?.trim() || post.caption).trim();
  const tags = post.hashtags.map((t) => `#${t}`).join(" ");
  return [text, tags].filter(Boolean).join("\n\n");
}
