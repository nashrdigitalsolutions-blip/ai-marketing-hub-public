import { z } from "zod";
import { BRAND_LANGUAGES } from "./validation";

// ───────────────────────────── Comments ─────────────────────────────

export const COMMENT_VIEWS = ["all", "needs_reply", "buyers", "questions", "complaints", "spam", "hidden"] as const;
export type CommentView = (typeof COMMENT_VIEWS)[number];

/** Intents that mean the commenter is interested in buying. */
export const BUYER_INTENTS = ["buying_intent", "price_inquiry", "availability", "discount_request"] as const;
export const QUESTION_INTENTS = ["product_question", "faq", "shipping_inquiry", "order_status", "greeting", "other"] as const;
export const COMPLAINT_INTENTS = ["complaint", "refund_request"] as const;

export const commentListQuerySchema = z.object({
  view: z.enum(COMMENT_VIEWS).default("all"),
  brandId: z.string().min(1).optional(),
  accountId: z.string().min(1).optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type CommentListQuery = z.infer<typeof commentListQuerySchema>;

export const hideCommentSchema = z.object({ hidden: z.boolean() });
export const privateReplySchema = z.object({ text: z.string().trim().min(1, "Write a reply").max(1000, "Private replies are limited to 1000 characters") });

// ───────────────────────────── Ads ─────────────────────────────

export const AD_OBJECTIVES = ["OUTCOME_LEADS", "OUTCOME_AWARENESS", "OUTCOME_TRAFFIC", "OUTCOME_ENGAGEMENT", "OUTCOME_SALES"] as const;
export type AdObjective = (typeof AD_OBJECTIVES)[number];
export const AD_OBJECTIVE_LABELS: Record<string, string> = {
  OUTCOME_LEADS: "Leads",
  OUTCOME_AWARENESS: "Awareness",
  OUTCOME_TRAFFIC: "Traffic",
  OUTCOME_ENGAGEMENT: "Engagement",
  OUTCOME_SALES: "Sales",
};

export const AD_PERIODS = [7, 14, 30, 60] as const;

const money = z.coerce.number().positive("Enter an amount above zero").max(100_000_000);

export const adsOverviewQuerySchema = z.object({
  brandId: z.string().min(1).optional(),
  adAccountId: z.string().min(1).optional(),
  days: z.coerce
    .number()
    .int()
    .refine((d) => (AD_PERIODS as readonly number[]).includes(d), "Choose 7, 14, 30 or 60 days")
    .default(14),
});
export type AdsOverviewQuery = z.infer<typeof adsOverviewQuerySchema>;

export const connectAdAccountSchema = z.object({ brandId: z.string().min(1) });

/**
 * Direct campaign edits by an ads manager. Lowering a budget and pausing apply
 * at once; raising a budget or resuming spend becomes an approval request.
 */
export const updateCampaignSchema = z
  .object({
    dailyBudget: money.optional(),
    /** The campaign's hard daily cap; null removes it. */
    budgetLimit: money.nullable().optional(),
    status: z.enum(["ACTIVE", "PAUSED"]).optional(),
    note: z.string().trim().max(500).optional(),
  })
  .refine((v) => v.dailyBudget !== undefined || v.budgetLimit !== undefined || v.status !== undefined, "Nothing to change");
export type UpdateCampaignInput = z.infer<typeof updateCampaignSchema>;

export const createCampaignDraftSchema = z
  .object({
    brandId: z.string().min(1),
    adAccountId: z.string().min(1, "Choose an ad account"),
    name: z.string().trim().min(3, "Name the campaign").max(200),
    objective: z.enum(AD_OBJECTIVES),
    dailyBudget: money,
    budgetLimit: money,
    productId: z.string().min(1).nullable().optional(),
    adCopy: z
      .object({
        primaryText: z.string().trim().max(2200).default(""),
        headline: z.string().trim().max(255).default(""),
        description: z.string().trim().max(255).default(""),
        cta: z.string().trim().max(40).default(""),
      })
      .optional(),
  })
  .refine((v) => v.dailyBudget <= v.budgetLimit, { message: "The daily budget cannot be above the budget limit", path: ["dailyBudget"] });
export type CreateCampaignDraftInput = z.infer<typeof createCampaignDraftSchema>;

export const adRecommendationRequestSchema = z.object({
  type: z.enum(["INCREASE_BUDGET", "DECREASE_BUDGET", "PAUSE", "RESUME", "LAUNCH"]),
  proposedDailyBudget: money.optional(),
  note: z.string().trim().max(500).optional(),
});
export type AdRecommendationRequest = z.infer<typeof adRecommendationRequestSchema>;

export const adDecisionSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  note: z.string().trim().max(500).optional(),
});

export const adCopyRequestSchema = z.object({
  brandId: z.string().min(1),
  productId: z.string().min(1).nullable().optional(),
  objective: z.enum(AD_OBJECTIVES).default("OUTCOME_LEADS"),
  language: z.enum(BRAND_LANGUAGES).default("en"),
  audience: z.string().trim().max(300).optional(),
  notes: z.string().trim().max(500).optional(),
});
export type AdCopyRequest = z.infer<typeof adCopyRequestSchema>;
