import { z } from "zod";
import { CONSENT_STATUSES } from "./inbox";

export const LEAD_STATUS_VALUES = ["NEW", "CONTACTED", "QUALIFIED", "PROPOSAL", "WON", "LOST"] as const;
export type LeadStatusName = (typeof LEAD_STATUS_VALUES)[number];
export const LEAD_STATUS_LABELS: Record<LeadStatusName, string> = {
  NEW: "New",
  CONTACTED: "Contacted",
  QUALIFIED: "Qualified",
  PROPOSAL: "Proposal",
  WON: "Won",
  LOST: "Lost",
};

export const LEAD_CATEGORY_VALUES = ["HOT", "WARM", "COLD"] as const;
export type LeadCategoryName = (typeof LEAD_CATEGORY_VALUES)[number];

export const LEAD_SOURCE_VALUES = ["INSTAGRAM_DM", "MESSENGER", "COMMENT", "AD", "WEBSITE", "MANUAL"] as const;
export type LeadSourceName = (typeof LEAD_SOURCE_VALUES)[number];
export const LEAD_SOURCE_LABELS: Record<LeadSourceName, string> = {
  INSTAGRAM_DM: "Instagram DM",
  MESSENGER: "Messenger",
  COMMENT: "Comment",
  AD: "Ad",
  WEBSITE: "Website",
  MANUAL: "Added manually",
};

export const STAGE_VALUES = ["DISCOVERY", "PROPOSAL", "NEGOTIATION", "WON", "LOST"] as const;
export type StageName = (typeof STAGE_VALUES)[number];
export const STAGE_LABELS: Record<StageName, string> = {
  DISCOVERY: "Discovery",
  PROPOSAL: "Proposal",
  NEGOTIATION: "Negotiation",
  WON: "Won",
  LOST: "Lost",
};

export const FOLLOW_UP_FILTERS = ["overdue", "today", "week", "none"] as const;
export const LEAD_SORTS = ["score", "recent", "followup", "created"] as const;
export const TASK_VIEWS = ["mine", "all", "overdue", "today", "upcoming", "done"] as const;
export type TaskView = (typeof TASK_VIEWS)[number];

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Must be ${max} characters or fewer`)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();

const optionalEmail = z
  .string()
  .trim()
  .max(200)
  .transform((v) => (v === "" ? null : v.toLowerCase()))
  .refine((v) => v === null || z.string().email().safeParse(v).success, "Enter a valid email address")
  .nullable()
  .optional();

const optionalPhone = z
  .string()
  .trim()
  .max(30)
  .transform((v) => (v === "" ? null : v))
  .refine((v) => v === null || /^\+?[\d\s()-]{7,20}$/.test(v), "Enter a valid phone number")
  .nullable()
  .optional();

const optionalDate = z
  .union([z.string().datetime({ offset: true }), z.literal(""), z.null()])
  .transform((v) => (v ? new Date(v) : null))
  .optional();

const id = z.string().min(1).max(64);

/** Accepts "a,b" or repeated values for multi-select filters. */
const csvEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .optional()
    .transform((v) => (v ? v.split(",").filter(Boolean) : []))
    .pipe(z.array(z.enum(values)).max(values.length));

export const leadListQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: csvEnum(LEAD_STATUS_VALUES),
  category: csvEnum(LEAD_CATEGORY_VALUES),
  source: csvEnum(LEAD_SOURCE_VALUES),
  /** "me", "unassigned" or a user id. */
  assignee: z.string().trim().max(64).optional(),
  followUp: z.enum(FOLLOW_UP_FILTERS).optional(),
  /** open = everything except won/lost (default), all = include closed. */
  scope: z.enum(["open", "all", "closed"]).default("open"),
  brandId: z.string().min(1).optional(),
  accountId: z.string().min(1).optional(),
  sort: z.enum(LEAD_SORTS).default("score"),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type LeadListQuery = z.infer<typeof leadListQuerySchema>;

export const createLeadSchema = z.object({
  brandId: id,
  name: z.string().trim().min(1, "Name is required").max(120),
  email: optionalEmail,
  phone: optionalPhone,
  source: z.enum(LEAD_SOURCE_VALUES).default("MANUAL"),
  productInterest: optionalText(200),
  budget: optionalText(100),
  purchaseTimeframe: optionalText(100),
  status: z.enum(LEAD_STATUS_VALUES).default("NEW"),
  assignedToId: id.nullable().optional(),
  notes: optionalText(4000),
  nextFollowUpAt: optionalDate,
  consentStatus: z.enum(CONSENT_STATUSES).default("UNKNOWN"),
});
export type CreateLeadInput = z.infer<typeof createLeadSchema>;

export const updateLeadSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(120).optional(),
    email: optionalEmail,
    phone: optionalPhone,
    source: z.enum(LEAD_SOURCE_VALUES).optional(),
    productInterest: optionalText(200),
    budget: optionalText(100),
    purchaseTimeframe: optionalText(100),
    status: z.enum(LEAD_STATUS_VALUES).optional(),
    lostReason: optionalText(300),
    assignedToId: id.nullable().optional(),
    notes: optionalText(4000),
    nextFollowUpAt: optionalDate,
    consentStatus: z.enum(CONSENT_STATUSES).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Nothing to update");
export type UpdateLeadInput = z.infer<typeof updateLeadSchema>;

export const leadNoteSchema = z.object({ text: z.string().trim().min(1, "Write a note first").max(2000) });

export const taskListQuerySchema = z.object({
  view: z.enum(TASK_VIEWS).default("mine"),
  brandId: z.string().min(1).optional(),
  leadId: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export type TaskListQuery = z.infer<typeof taskListQuerySchema>;

export const createTaskSchema = z
  .object({
    leadId: id.optional(),
    brandId: id.optional(),
    title: z.string().trim().min(1, "Title is required").max(200),
    notes: optionalText(2000),
    dueAt: z.string().datetime({ offset: true }).transform((v) => new Date(v)),
    assignedToId: id.nullable().optional(),
    priority: z.number().int().min(1).max(3).default(1),
  })
  .refine((v) => v.leadId || v.brandId, "Choose a lead or a brand");
export type CreateTaskInput = z.infer<typeof createTaskSchema>;

export const updateTaskSchema = z
  .object({
    status: z.enum(["OPEN", "DONE", "CANCELLED"]).optional(),
    title: z.string().trim().min(1).max(200).optional(),
    notes: optionalText(2000),
    dueAt: z
      .string()
      .datetime({ offset: true })
      .transform((v) => new Date(v))
      .optional(),
    assignedToId: id.nullable().optional(),
    priority: z.number().int().min(1).max(3).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Nothing to update");
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;

const money = z.coerce.number().min(0, "Value can't be negative").max(1_000_000_000);
const httpsUrl = z
  .string()
  .trim()
  .max(500)
  .transform((v) => (v === "" ? null : v))
  .refine((v) => v === null || /^https:\/\/[^\s]+$/i.test(v), "Use an https:// link")
  .nullable()
  .optional();

export const createOpportunitySchema = z.object({
  leadId: id,
  productId: id.nullable().optional(),
  quantity: z.coerce.number().int().min(1).max(10_000).default(1),
  title: optionalText(200),
  /** When omitted, value = product price × quantity. */
  value: money.optional(),
  stage: z.enum(STAGE_VALUES).default("DISCOVERY"),
  probability: z.coerce.number().int().min(0).max(100).optional(),
  expectedCloseDate: optionalDate,
  ownerId: id.nullable().optional(),
  checkoutUrl: httpsUrl,
});
export type CreateOpportunityInput = z.infer<typeof createOpportunitySchema>;

export const updateOpportunitySchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    value: money.optional(),
    stage: z.enum(STAGE_VALUES).optional(),
    probability: z.coerce.number().int().min(0).max(100).optional(),
    expectedCloseDate: optionalDate,
    ownerId: id.nullable().optional(),
    checkoutUrl: httpsUrl,
    lostReason: optionalText(300),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Nothing to update");
export type UpdateOpportunityInput = z.infer<typeof updateOpportunitySchema>;

export const pipelineQuerySchema = z.object({
  brandId: z.string().min(1).optional(),
  ownerId: z.string().trim().max(64).optional(),
  q: z.string().trim().max(100).optional(),
});
export type PipelineQuery = z.infer<typeof pipelineQuerySchema>;

export const markNotificationsSchema = z.union([z.object({ ids: z.array(id).min(1).max(100) }), z.object({ all: z.literal(true) })]);
export type MarkNotificationsInput = z.infer<typeof markNotificationsSchema>;
