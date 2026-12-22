import { z } from "zod";

export const INBOX_CHANNELS = ["INSTAGRAM_DM", "MESSENGER", "INSTAGRAM_COMMENT", "FACEBOOK_COMMENT"] as const;
export type InboxChannelValue = (typeof INBOX_CHANNELS)[number];

export const INBOX_CHANNEL_LABELS: Record<InboxChannelValue, string> = {
  INSTAGRAM_DM: "Instagram DM",
  MESSENGER: "Messenger",
  INSTAGRAM_COMMENT: "Instagram comment",
  FACEBOOK_COMMENT: "Facebook comment",
};

export const CONVERSATION_STATUSES = ["OPEN", "PENDING", "ESCALATED", "RESOLVED"] as const;
export const CONVERSATION_MODES = ["AI", "HUMAN"] as const;
export const CONSENT_STATUSES = ["UNKNOWN", "GRANTED", "DENIED", "WITHDRAWN"] as const;

/** Inbox list tabs. "needs_reply" = open or escalated with unread customer messages. */
export const INBOX_VIEWS = ["all", "needs_reply", "pending", "escalated", "resolved", "mine"] as const;
export type InboxView = (typeof INBOX_VIEWS)[number];

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Must be ${max} characters or fewer`)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();

export const inboxListQuerySchema = z.object({
  view: z.enum(INBOX_VIEWS).default("all"),
  channel: z.enum(INBOX_CHANNELS).optional(),
  mode: z.enum(CONVERSATION_MODES).optional(),
  q: z.string().trim().max(100).optional(),
  brandId: z.string().min(1).optional(),
  accountId: z.string().min(1).optional(),
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(40),
});
export type InboxListQuery = z.infer<typeof inboxListQuerySchema>;

export const updateConversationSchema = z
  .object({
    mode: z.enum(CONVERSATION_MODES).optional(),
    status: z.enum(CONVERSATION_STATUSES).optional(),
    assignedToId: z.string().min(1).nullable().optional(),
    priority: z.number().int().min(0).max(2).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Nothing to update");
export type UpdateConversationInput = z.infer<typeof updateConversationSchema>;

const replyText = z.string().trim().min(1, "Write a reply first").max(2000, "Replies are limited to 2000 characters");

export const sendReplySchema = z.object({
  text: replyText,
  /** The AI draft this reply was based on; it is retired once the reply is sent. */
  fromDraftId: z.string().min(1).optional(),
});
export type SendReplyInput = z.infer<typeof sendReplySchema>;

export const approveReplySchema = z.object({ text: replyText.optional() });
export const rejectReplySchema = z.object({ note: optionalText(500) });

export const updateCustomerSchema = z
  .object({
    name: optionalText(120),
    email: z
      .string()
      .trim()
      .max(254)
      .transform((v) => (v === "" ? null : v))
      .nullable()
      .optional()
      .refine((v) => v == null || z.string().email().safeParse(v).success, "Enter a valid email address"),
    phone: optionalText(40),
    consentStatus: z.enum(CONSENT_STATUSES).optional(),
    tags: z.array(z.string().trim().min(1).max(30)).max(10).optional(),
    notes: optionalText(2000),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Nothing to update");
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;

/** Mock Social API: pretend a customer wrote in, to try the inbox without Meta. */
export const simulateMessageSchema = z.object({
  socialAccountId: z.string().min(1),
  channel: z.enum(INBOX_CHANNELS),
  customerName: z.string().trim().min(1, "Enter a customer name").max(80),
  text: z.string().trim().min(1, "Enter a message").max(1000),
});
export type SimulateMessageInput = z.infer<typeof simulateMessageSchema>;

export const AGENT_TYPES = ["CONTENT", "SUPPORT", "SALES", "LEAD", "COMMENT", "ADS", "ANALYTICS"] as const;
export type AgentTypeValue = (typeof AGENT_TYPES)[number];

export const updateAgentSettingSchema = z
  .object({
    isEnabled: z.boolean().optional(),
    autoExecute: z.boolean().optional(),
    requireApproval: z.boolean().optional(),
    confidenceThreshold: z.number().min(0.5, "Use at least 50%").max(0.99, "Use at most 99%").optional(),
    provider: z.enum(["OLLAMA", "MOCK"]).optional(),
    model: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .regex(/^[\w.:\-/]+$/, "Use a model name like llama3.2:3b")
      .optional(),
    temperature: z.number().min(0).max(1.5).optional(),
    instructions: optionalText(2000),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Nothing to update");
export type UpdateAgentSettingInput = z.infer<typeof updateAgentSettingSchema>;
