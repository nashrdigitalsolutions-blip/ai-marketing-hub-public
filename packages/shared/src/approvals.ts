import { z } from "zod";
import { hasPermission, type Permission, type Role } from "./rbac";

// ───────────────────────────── Approval Center ─────────────────────────────

export const APPROVAL_TYPES = ["CONTENT_PUBLISH", "AI_REPLY", "SALES_OFFER", "AD_CAMPAIGN", "BUDGET_CHANGE", "CUSTOMER_ACTION"] as const;
export type ApprovalTypeName = (typeof APPROVAL_TYPES)[number];
export const APPROVAL_STATUSES = ["PENDING", "APPROVED", "REJECTED", "EXECUTED", "FAILED", "EXPIRED"] as const;
export type ApprovalStatusName = (typeof APPROVAL_STATUSES)[number];

export const APPROVAL_TYPE_LABELS: Record<ApprovalTypeName, string> = {
  CONTENT_PUBLISH: "Content publishing",
  AI_REPLY: "AI reply",
  SALES_OFFER: "Sales offer",
  AD_CAMPAIGN: "Ad campaign",
  BUDGET_CHANGE: "Budget change",
  CUSTOMER_ACTION: "Customer action",
};

/** Money or commitments to customers: only owners and admins decide these. */
export const FINANCIAL_APPROVAL_TYPES: readonly ApprovalTypeName[] = ["AD_CAMPAIGN", "BUDGET_CHANGE", "SALES_OFFER"];

/** The permission a person needs to decide (or edit) an approval of this type. */
export function approvalPermission(type: ApprovalTypeName): Permission {
  if (FINANCIAL_APPROVAL_TYPES.includes(type)) return "approval:decide_financial";
  if (type === "AI_REPLY") return "inbox:reply";
  return "approval:decide";
}

export function canDecideApproval(role: Role, type: ApprovalTypeName): boolean {
  return hasPermission(role, approvalPermission(type));
}

export const APPROVAL_VIEWS = ["pending", "history", "all"] as const;

export const approvalListQuerySchema = z.object({
  view: z.enum(APPROVAL_VIEWS).default("pending"),
  type: z.enum(APPROVAL_TYPES).optional(),
  status: z.enum(APPROVAL_STATUSES).optional(),
  risk: z.enum(["LOW", "MEDIUM", "HIGH"]).optional(),
  brandId: z.string().min(1).optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type ApprovalListQuery = z.infer<typeof approvalListQuerySchema>;

/** What an approver may change before deciding. Only the field that fits the type is used. */
export const approvalEditSchema = z
  .object({
    /** CONTENT_PUBLISH: the post caption */
    caption: z.string().trim().min(1, "The caption can't be empty").max(2200, "Instagram captions are limited to 2200 characters").optional(),
    /** AI_REPLY: the reply text sent to the customer */
    reply: z.string().trim().min(1, "The reply can't be empty").max(1000, "Replies are limited to 1000 characters").optional(),
    /** BUDGET_CHANGE: the new daily budget */
    proposedDailyBudget: z.coerce.number().positive("The budget must be more than zero").max(100_000_000).optional(),
    /** SALES_OFFER / CUSTOMER_ACTION: what will be offered or done */
    summary: z.string().trim().min(1).max(1000).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: "Nothing to change" });
export type ApprovalEditInput = z.infer<typeof approvalEditSchema>;

export const approvalDecisionSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  note: z.string().trim().max(500).optional(),
  /** Optional edit applied in the same step, before approving. */
  edit: approvalEditSchema.optional(),
});
export type ApprovalDecisionInput = z.infer<typeof approvalDecisionSchema>;

export const bulkApprovalSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(25),
  decision: z.enum(["approve", "reject"]),
  note: z.string().trim().max(500).optional(),
});

// ───────────────────────────── Reports ─────────────────────────────

export const REPORT_PERIODS = ["DAILY", "WEEKLY", "MONTHLY"] as const;
export type ReportPeriodName = (typeof REPORT_PERIODS)[number];

export const generateReportSchema = z.object({
  period: z.enum(REPORT_PERIODS).default("DAILY"),
  brandId: z.string().min(1).nullish(),
  useAi: z.boolean().default(true),
});

export const reportListQuerySchema = z.object({
  period: z.enum(REPORT_PERIODS).optional(),
  brandId: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(60).default(20),
});

export const ANALYTICS_RANGES = [1, 7, 30, 90] as const;
export const analyticsQuerySchema = z.object({
  days: z.coerce
    .number()
    .int()
    .refine((d) => (ANALYTICS_RANGES as readonly number[]).includes(d), "Choose 1, 7, 30 or 90 days")
    .default(30),
  brandId: z.string().min(1).optional(),
});

// ───────────────────────────── Automations ─────────────────────────────

export const updateWorkflowSchema = z.object({ isActive: z.boolean() });

/** n8n reports the outcome of a run it executed. */
export const automationLogSchema = z.object({
  workflowKey: z.string().trim().min(1).max(60).regex(/^[a-z0-9-]+$/, "Use the workflow key, e.g. daily-report"),
  organizationId: z.string().min(1).optional(),
  status: z.enum(["SUCCESS", "FAILED", "SKIPPED"]),
  message: z.string().trim().max(1000).optional(),
  durationMs: z.number().int().min(0).max(86_400_000).optional(),
});
