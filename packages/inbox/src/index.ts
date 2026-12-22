/**
 * Unified inbox engine, shared by the webhook route, the inbox API and the
 * background worker so every path follows the same rules:
 *
 * - Inbound messages are de-duplicated by Meta's message/comment id.
 * - Each inbound message is handled by the support agent exactly once
 *   (claimed with an atomic compare-and-set on `processedAt`).
 * - Replies are only ever sent into an existing conversation, inside Meta's
 *   messaging window; there is no bulk or unsolicited messaging.
 * - A reply is sent at most once (compare-and-set on `sendAttempts`).
 */
import { prisma as defaultPrisma, Prisma, type PrismaClient } from "@aimh/database";
import {
  aiConfigFromEnv,
  buildSupportMessages,
  classifyMessage,
  createAiProvider,
  decideSupportAction,
  messagingWindow,
  parseSupportOutput,
  simulateSupportReply,
  type AiConfig,
  type AiProvider,
  type Classification,
  type HistoryItem,
  type SupportDecision,
  type SupportDraft,
  type SupportProduct,
} from "@aimh/ai";
import {
  classifyPublishError,
  createGraphClient,
  GraphMessenger,
  liveConfigProblems,
  metaConfigFromEnv,
  MockMessenger,
  PRIVATE_REPLY_WINDOW_MS,
  ReplyValidationError,
  type InboundEvent,
  type MetaConfig,
  type MetaMessenger,
} from "@aimh/meta";
import { CrmEngine, type CaptureResult } from "@aimh/crm";
import { decryptSecret } from "@aimh/shared/server";
import { loadBrandKnowledge } from "./knowledge";

export { loadBrandKnowledge } from "./knowledge";

export const WORKFLOW_KEY = "inbox-automation";
export const COMMENT_WORKFLOW_KEY = "comment-automation";
/** In-call retries for temporary Meta errors (a 5xx answer means nothing was delivered). */
const SEND_RETRY_DELAYS_MS = [500, 1500];
/** Inbound messages older than this are not answered automatically by the worker. */
const MAX_AUTO_AGE_MS = 24 * 60 * 60 * 1000;

export interface InboxDeps {
  prisma?: PrismaClient;
  metaConfig?: MetaConfig;
  aiConfig?: AiConfig;
  now?: () => Date;
  mockMessenger?: MetaMessenger;
  liveMessenger?: MetaMessenger;
  aiProvider?: AiProvider;
  crm?: CrmEngine;
  sleep?: (ms: number) => Promise<void>;
  log?: (msg: string) => void;
}

export interface IngestResult {
  status: "created" | "duplicate" | "unknown_account";
  organizationId?: string;
  conversationId?: string;
  messageId?: string;
}

export interface AgentResult {
  status: "handled" | "already_processed" | "superseded" | "not_found";
  action?: SupportDecision["action"];
  replyId?: string | null;
  sent?: boolean;
  simulatedAi?: boolean;
  lead?: CaptureResult | null;
  /** Comments: what the comment agent did with spam. */
  moderation?: "hidden" | "flagged" | "hide_failed" | null;
}

export interface SendResult {
  ok: boolean;
  status: "SENT" | "FAILED" | "SKIPPED";
  error?: string;
  simulated?: boolean;
}

export class SendError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

function errorMessage(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, 500);
}

function isUniqueViolation(err: unknown) {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

export class InboxEngine {
  readonly prisma: PrismaClient;
  private readonly cfg: MetaConfig;
  private readonly ai: AiConfig;
  private readonly now: () => Date;
  private readonly mock: MetaMessenger;
  private live: MetaMessenger | undefined;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly log: (msg: string) => void;
  private readonly aiProvider: AiProvider | undefined;
  readonly crm: CrmEngine;

  constructor(deps: InboxDeps = {}) {
    this.prisma = deps.prisma ?? defaultPrisma;
    this.cfg = deps.metaConfig ?? metaConfigFromEnv();
    this.ai = deps.aiConfig ?? aiConfigFromEnv();
    this.now = deps.now ?? (() => new Date());
    this.mock = deps.mockMessenger ?? new MockMessenger();
    this.live = deps.liveMessenger;
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.log = deps.log ?? (() => {});
    this.aiProvider = deps.aiProvider;
    this.crm = deps.crm ?? new CrmEngine({ prisma: this.prisma, now: this.now, log: this.log });
  }

  private liveMessenger(): MetaMessenger {
    if (!this.live) {
      const problems = liveConfigProblems(this.cfg);
      if (problems.length) throw new SendError(`Live Meta mode is not configured: ${problems.join("; ")}`, 503);
      this.live = new GraphMessenger(createGraphClient(this.cfg));
    }
    return this.live;
  }

  // ───────────────────────────── Ingestion ─────────────────────────────

  /**
   * Stores one customer message or comment. The account is found by its Meta
   * id (webhooks) or given directly (the mock simulator). Re-delivered events
   * are recognised by their message id and ignored.
   */
  async ingest(event: InboundEvent, opts: { socialAccountId?: string; isMock?: boolean } = {}): Promise<IngestResult> {
    const db = this.prisma;
    const account = opts.socialAccountId
      ? await db.socialAccount.findUnique({ where: { id: opts.socialAccountId } })
      : await db.socialAccount.findFirst({
          where: { externalId: event.accountExternalId, platform: event.platform, status: { not: "DISCONNECTED" } },
          orderBy: { updatedAt: "desc" },
        });
    if (!account || account.status === "DISCONNECTED") return { status: "unknown_account" };

    const dupe = await db.message.findUnique({ where: { externalMessageId: event.externalMessageId }, select: { id: true, conversationId: true } });
    if (dupe) return { status: "duplicate", organizationId: account.organizationId, conversationId: dupe.conversationId, messageId: dupe.id };

    const isMock = opts.isMock ?? account.isMock;
    const at = event.timestamp > this.now() ? this.now() : event.timestamp;
    const subject = event.channel.endsWith("COMMENT") ? await this.commentSubject(account.organizationId, event.postId) : null;

    for (let attempt = 0; ; attempt++) {
      try {
        return await db.$transaction(async (tx) => {
          const customer = await tx.customer.upsert({
            where: { brandId_platform_externalId: { brandId: account.brandId, platform: account.platform, externalId: event.senderId } },
            create: {
              organizationId: account.organizationId,
              brandId: account.brandId,
              platform: account.platform,
              externalId: event.senderId,
              name: event.senderName,
              username: event.senderUsername,
              isMock,
            },
            update: {
              ...(event.senderName ? { name: event.senderName } : {}),
              ...(event.senderUsername ? { username: event.senderUsername } : {}),
            },
          });
          const existing = await tx.conversation.findUnique({
            where: { socialAccountId_externalThreadId: { socialAccountId: account.id, externalThreadId: event.threadId } },
          });
          const conversation = existing
            ? await tx.conversation.update({
                where: { id: existing.id },
                data: {
                  lastMessageAt: at,
                  lastInboundAt: at,
                  unreadCount: { increment: 1 },
                  // A new message re-opens a resolved conversation; escalations stay escalated.
                  ...(existing.status === "RESOLVED" ? { status: "OPEN" as const } : {}),
                },
              })
            : await tx.conversation.create({
                data: {
                  organizationId: account.organizationId,
                  brandId: account.brandId,
                  socialAccountId: account.id,
                  customerId: customer.id,
                  channel: event.channel,
                  externalThreadId: event.threadId,
                  externalPostId: event.postId,
                  subject,
                  lastMessageAt: at,
                  lastInboundAt: at,
                  unreadCount: 1,
                  isMock,
                },
              });
          const message = await tx.message.create({
            data: {
              organizationId: account.organizationId,
              conversationId: conversation.id,
              direction: "INBOUND",
              senderType: "CUSTOMER",
              content: event.text,
              externalMessageId: event.externalMessageId,
              status: "RECEIVED",
              createdAt: at,
            },
          });
          return { status: "created" as const, organizationId: account.organizationId, conversationId: conversation.id, messageId: message.id };
        });
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        // A concurrent delivery created the same message or conversation first.
        const again = await db.message.findUnique({ where: { externalMessageId: event.externalMessageId }, select: { id: true, conversationId: true } });
        if (again) return { status: "duplicate", organizationId: account.organizationId, conversationId: again.conversationId, messageId: again.id };
        if (attempt >= 1) throw err;
      }
    }
  }

  private async commentSubject(organizationId: string, postId: string | null): Promise<string> {
    if (!postId) return "Comment";
    const pub = await this.prisma.postPublication.findFirst({ where: { organizationId, externalPostId: postId }, select: { post: { select: { title: true } } } });
    return pub ? `Comment on "${pub.post.title}"` : "Comment on a post";
  }

  // ───────────────────────────── Support agent ─────────────────────────────

  /** Runs the support agent on one inbound message (at most once per message). */
  async runAgent(messageId: string): Promise<AgentResult> {
    const db = this.prisma;
    const now = this.now();
    const claim = await db.message.updateMany({ where: { id: messageId, direction: "INBOUND", processedAt: null }, data: { processedAt: now } });
    if (claim.count !== 1) {
      const exists = await db.message.count({ where: { id: messageId } });
      return { status: exists ? "already_processed" : "not_found" };
    }
    const started = Date.now();
    const message = await db.message.findUniqueOrThrow({
      where: { id: messageId },
      include: { conversation: { include: { customer: true, socialAccount: true } } },
    });
    const convo = message.conversation;

    // Several quick messages are answered once, together, by the newest one.
    const newer = await db.message.count({ where: { conversationId: convo.id, direction: "INBOUND", createdAt: { gt: message.createdAt } } });
    if (newer > 0) {
      await db.message.update({ where: { id: messageId }, data: { aiReasoning: "Answered together with the customer's next message." } });
      return { status: "superseded" };
    }

    // Comments are handled by the Comment agent (its own switch, auto-reply and threshold); DMs by the Support agent.
    const isComment = convo.channel.endsWith("COMMENT");
    const setting =
      (isComment ? await db.aiAgentSetting.findUnique({ where: { brandId_agentType: { brandId: convo.brandId, agentType: "COMMENT" } } }) : null) ??
      (await db.aiAgentSetting.findUnique({ where: { brandId_agentType: { brandId: convo.brandId, agentType: "SUPPORT" } } }));
    const settings = {
      isEnabled: setting?.isEnabled ?? true,
      autoExecute: setting?.autoExecute ?? false,
      confidenceThreshold: setting?.confidenceThreshold ?? 0.85,
    };
    const knowledge = await loadBrandKnowledge(db, convo.organizationId, convo.brandId);
    if (!knowledge) return { status: "not_found" };

    const contextProduct = await this.commentProduct(convo.organizationId, convo.externalPostId, knowledge.products);
    const classification = classifyMessage(message.content, knowledge.products, contextProduct);

    // The lead agent updates the CRM whatever the conversation mode; it never blocks the reply.
    let lead: CaptureResult | null = null;
    try {
      lead = await this.crm.captureFromMessage({
        organizationId: convo.organizationId,
        brandId: convo.brandId,
        socialAccountId: convo.socialAccountId,
        conversationId: convo.id,
        channel: convo.channel,
        conversationAssigneeId: convo.assignedToId,
        customer: convo.customer,
        text: message.content,
        intent: classification.intent,
        topics: classification.topics,
        sentiment: classification.sentiment,
        products: classification.products,
        at: message.createdAt,
      });
    } catch (err) {
      this.log(`[inbox] lead capture failed for message ${messageId}: ${errorMessage(err)}`);
    }

    // In Human mode (or with the agent off) the AI only labels the message.
    if (convo.mode === "HUMAN" || !settings.isEnabled) {
      await db.message.update({ where: { id: messageId }, data: { intent: classification.intent, sentiment: classification.sentiment } });
      await db.conversation.update({ where: { id: convo.id }, data: { lastIntent: classification.intent } });
      return { status: "handled", action: "none", replyId: null, lead };
    }

    const sales = await db.aiAgentSetting.findUnique({ where: { brandId_agentType: { brandId: convo.brandId, agentType: "SALES" } }, select: { isEnabled: true } });
    const history = await this.history(convo.id, message.createdAt);
    const { draft, simulated, model, notice } = await this.draftReply({
      text: message.content,
      classification,
      knowledge,
      history,
      channel: convo.channel,
      customerName: convo.customer.name,
      instructions: setting?.instructions ?? null,
      model: setting?.model,
      temperature: setting?.temperature,
      forceMock: setting?.provider === "MOCK",
    });
    const window = messagingWindow(convo.channel, convo.lastInboundAt, now, "AI");
    const proposed = decideSupportAction({
      message: message.content,
      classification,
      draft,
      grounding: knowledge.grounding,
      settings: { ...settings, salesEnabled: sales?.isEnabled ?? true },
      mode: convo.mode,
      windowOpen: window.open,
      consent: convo.customer.consentStatus,
    });
    // If the configured AI failed, a person checks the fallback text before a customer sees it.
    const aiFailed = simulated && this.ai.provider !== "mock" && setting?.provider !== "MOCK";
    const decision = aiFailed && proposed.action === "auto_send" ? { ...proposed, action: "needs_approval" as const } : proposed;

    const reasoning = [...decision.reasons, ...(notice ? [notice] : [])].join(" · ");
    await db.message.update({
      where: { id: messageId },
      data: { intent: decision.intent, sentiment: classification.sentiment, aiConfidence: decision.confidence, aiReasoning: reasoning, aiFlags: decision.flags },
    });

    let replyId: string | null = null;
    let sent = false;
    let moderation: AgentResult["moderation"] = null;
    const replyText = draft.reply.trim();

    // A new customer message makes older unsent AI drafts stale.
    if (decision.action !== "none") await this.discardStaleDrafts(convo.id);

    const createReply = (status: "DRAFT" | "PENDING_APPROVAL") =>
      db.message.create({
        data: {
          organizationId: convo.organizationId,
          conversationId: convo.id,
          direction: "OUTBOUND",
          senderType: "AI",
          content: replyText,
          status,
          intent: decision.intent,
          aiConfidence: decision.confidence,
          aiReasoning: reasoning,
          aiSimulated: simulated,
          aiFlags: decision.flags,
          createdAt: this.now(),
        },
      });

    switch (decision.action) {
      case "ignore":
        await db.conversation.update({
          where: { id: convo.id },
          data: { lastIntent: decision.intent, status: "RESOLVED", unreadCount: 0 },
        });
        // Spam comments are hidden (reversible, official moderation API) only when the Comment agent may act on its own;
        // otherwise they wait in Comments → Spam for a person.
        if (isComment && decision.intent === "spam") {
          if (settings.autoExecute) {
            const res = await this.moderateComment(messageId, true, "AI");
            moderation = res.ok ? "hidden" : "hide_failed";
          } else {
            moderation = "flagged";
          }
        }
        break;

      case "escalate": {
        if (replyText) replyId = (await createReply("DRAFT")).id;
        await db.conversation.update({
          where: { id: convo.id },
          data: { lastIntent: decision.intent, mode: "HUMAN", status: "ESCALATED", priority: 2, escalationReason: decision.escalationReason },
        });
        break;
      }

      case "needs_approval": {
        const reply = await createReply("PENDING_APPROVAL");
        replyId = reply.id;
        await db.approval.create({
          data: {
            organizationId: convo.organizationId,
            brandId: convo.brandId,
            socialAccountId: convo.socialAccountId,
            type: "AI_REPLY",
            riskLevel: decision.flags.length ? "HIGH" : "MEDIUM",
            title: `AI reply to ${convo.customer.name ?? convo.customer.username ?? "a customer"}`,
            summary: replyText.slice(0, 500),
            aiReasoning: reasoning.slice(0, 1000),
            requestedByAgent: "Support Agent",
            // Direct messages may only get an automated reply within 24 hours of the customer's message.
            expiresAt: isComment ? null : new Date(message.createdAt.getTime() + 24 * 3600_000),
            entityType: "message",
            entityId: reply.id,
            payload: {
              conversationId: convo.id,
              messageId: reply.id,
              reply: replyText,
              customerMessage: message.content.slice(0, 1000),
              confidence: decision.confidence,
              intent: decision.intent,
              simulated,
            },
          },
        });
        await db.conversation.update({ where: { id: convo.id }, data: { lastIntent: decision.intent, status: "PENDING", escalationReason: null } });
        break;
      }

      case "auto_send": {
        const reply = await db.message.create({
          data: {
            organizationId: convo.organizationId,
            conversationId: convo.id,
            direction: "OUTBOUND",
            senderType: "AI",
            content: replyText,
            status: "PENDING_APPROVAL",
            intent: decision.intent,
            aiConfidence: decision.confidence,
            aiReasoning: reasoning,
            aiSimulated: simulated,
            aiFlags: decision.flags,
            createdAt: this.now(),
          },
        });
        replyId = reply.id;
        const res = await this.send(reply.id, { sender: "AI" });
        sent = res.ok;
        await db.conversation.update({
          where: { id: convo.id },
          data: sent
            ? { lastIntent: decision.intent, status: "RESOLVED", unreadCount: 0, escalationReason: null }
            : { lastIntent: decision.intent, status: "OPEN" },
        });
        break;
      }

      default:
        break;
    }

    await this.logRun(
      convo.organizationId,
      `${isComment ? "comment" : "support"}.${decision.action}${moderation ? `.${moderation}` : ""}`,
      decision.action === "auto_send" && !sent ? "FAILED" : "SUCCESS",
      `${{ auto_send: sent ? "Auto-replied" : "Auto-reply failed", needs_approval: "Reply sent for approval", escalate: "Escalated to a human", ignore: "Ignored as spam", none: "No action" }[decision.action]} — ${decision.intent} (${Math.round(decision.confidence * 100)}%)${simulated ? " · simulated AI" : ""}`,
      { conversationId: convo.id, messageId, replyId, intent: decision.intent, confidence: decision.confidence, model, simulated, moderation },
      started,
      isComment ? COMMENT_WORKFLOW_KEY : WORKFLOW_KEY,
    );
    return { status: "handled", action: decision.action, replyId, sent, simulatedAi: simulated, lead, moderation };
  }

  /** Produces a draft reply: the local model when available, otherwise the grounded simulator. */
  async draftReply(input: {
    text: string;
    classification: Classification;
    knowledge: NonNullable<Awaited<ReturnType<typeof loadBrandKnowledge>>>;
    history: HistoryItem[];
    channel: "INSTAGRAM_DM" | "MESSENGER" | "FACEBOOK_COMMENT" | "INSTAGRAM_COMMENT";
    customerName: string | null;
    instructions: string | null;
    model?: string;
    temperature?: number;
    forceMock?: boolean;
  }): Promise<{ draft: SupportDraft; simulated: boolean; model: string; notice: string | null }> {
    const simulate = () => simulateSupportReply(input.text, input.classification, input.knowledge, input.customerName);
    if (this.ai.provider === "mock" || input.forceMock) {
      return { draft: simulate(), simulated: true, model: "simulated", notice: "Simulated AI (AI_PROVIDER=mock)" };
    }
    try {
      const provider = this.aiProvider ?? createAiProvider(this.ai);
      const res = await provider.chat(
        buildSupportMessages({ knowledge: input.knowledge, classification: input.classification, history: input.history, message: input.text, channel: input.channel, instructions: input.instructions }),
        { json: true, model: input.model || this.ai.model, temperature: input.temperature ?? 0.3, maxTokens: 500 },
      );
      const parsed = parseSupportOutput(res.text, input.classification.intent);
      if (!parsed) {
        return { draft: simulate(), simulated: true, model: "simulated", notice: "The model's answer could not be read; used the simulated agent" };
      }
      // An unclassified message is never "sure", whatever the model says.
      if (input.classification.intent === "other") parsed.confidence = Math.min(parsed.confidence, 0.75);
      return { draft: parsed, simulated: res.simulated, model: res.model, notice: null };
    } catch (err) {
      return { draft: simulate(), simulated: true, model: "simulated", notice: `The AI model did not answer (${errorMessage(err)}); used the simulated agent` };
    }
  }

  private async history(conversationId: string, before: Date): Promise<HistoryItem[]> {
    const rows = await this.prisma.message.findMany({
      where: { conversationId, createdAt: { lte: before }, status: { in: ["RECEIVED", "SENT"] } },
      orderBy: { createdAt: "desc" },
      take: 13,
      select: { direction: true, content: true },
    });
    // Drop the message being answered (the newest row); it is passed separately.
    return rows
      .slice(1)
      .reverse()
      .map((r) => ({ from: r.direction === "INBOUND" ? ("customer" as const) : ("brand" as const), text: r.content }));
  }

  private async commentProduct(organizationId: string, postId: string | null, products: SupportProduct[]): Promise<SupportProduct | null> {
    if (!postId) return null;
    const pub = await this.prisma.postPublication.findFirst({
      where: { organizationId, externalPostId: postId },
      select: { post: { select: { product: { select: { sku: true } } } } },
    });
    const sku = pub?.post.product?.sku;
    return sku ? (products.find((p) => p.sku === sku) ?? null) : null;
  }

  /** Unsent AI drafts and pending approvals in a conversation are replaced by a newer one. */
  async discardStaleDrafts(conversationId: string): Promise<void> {
    const stale = await this.prisma.message.findMany({
      where: { conversationId, direction: "OUTBOUND", senderType: "AI", status: { in: ["DRAFT", "PENDING_APPROVAL"] }, sendAttempts: 0 },
      select: { id: true },
    });
    if (stale.length === 0) return;
    const ids = stale.map((s) => s.id);
    await this.prisma.message.updateMany({ where: { id: { in: ids } }, data: { status: "DISCARDED" } });
    await this.prisma.approval.updateMany({
      where: { entityType: "message", entityId: { in: ids }, status: "PENDING" },
      data: { status: "EXPIRED", decisionNote: "Replaced by a newer AI draft after the customer wrote again." },
    });
  }

  // ───────────────────────────── Delivery ─────────────────────────────

  /**
   * Sends an outbound message. Checks the account, the messaging window and
   * that the message has not been sent already; temporary Meta errors are
   * retried a couple of times, everything else marks the message FAILED.
   */
  async send(messageId: string, opts: { sender: "AI" | "HUMAN" }): Promise<SendResult> {
    const db = this.prisma;
    const msg = await db.message.findUnique({
      where: { id: messageId },
      include: { conversation: { include: { customer: true, socialAccount: true } } },
    });
    if (!msg || msg.direction !== "OUTBOUND") throw new SendError("Message not found", 404);
    if (msg.status === "SENT") throw new SendError("This reply was already sent", 409);
    if (msg.status === "DISCARDED") throw new SendError("This draft was discarded", 409);

    // Compare-and-set: only one caller can send a given message.
    const claim = await db.message.updateMany({
      where: { id: messageId, sendAttempts: msg.sendAttempts, status: { notIn: ["SENT", "DISCARDED"] } },
      data: { sendAttempts: { increment: 1 } },
    });
    if (claim.count !== 1) throw new SendError("This reply is already being sent", 409);

    const convo = msg.conversation;
    const account = convo.socialAccount;
    const now = this.now();
    const fail = async (error: string): Promise<SendResult> => {
      await db.message.update({ where: { id: messageId }, data: { status: "FAILED", sendError: error.slice(0, 500) } });
      await this.markApproval(messageId, "FAILED", error);
      return { ok: false, status: "FAILED", error };
    };

    if (account.status === "DISCONNECTED") return fail(`${account.name} is disconnected. Reconnect it, then retry.`);
    if (account.tokenExpiresAt && account.tokenExpiresAt <= now) return fail(`The access token for ${account.name} has expired. Reconnect the account, then retry.`);
    const window = messagingWindow(convo.channel, convo.lastInboundAt, now, opts.sender);
    if (!window.open) {
      return fail(
        opts.sender === "HUMAN"
          ? "Meta only allows replies within 7 days of the customer's last message (human agent window). Wait for the customer to write again."
          : "Meta's 24-hour messaging window has closed, so automated replies are not allowed. A team member can still reply within 7 days.",
      );
    }

    const simulated = account.isMock || !account.accessTokenEncrypted || this.cfg.mode === "mock";
    let lastErr: unknown;
    for (let attempt = 0; attempt <= SEND_RETRY_DELAYS_MS.length; attempt++) {
      try {
        const messenger = simulated ? this.mock : this.liveMessenger();
        const res = await messenger.send({
          channel: convo.channel,
          accountExternalId: account.externalId,
          parentPageId: account.parentExternalId,
          accessToken: simulated ? "simulated" : decryptSecret(account.accessTokenEncrypted!),
          recipientId: convo.customer.externalId,
          commentId: convo.channel.endsWith("COMMENT") ? convo.externalThreadId : null,
          text: msg.content,
          humanAgentTag: window.kind === "human_agent",
        });
        const sentAt = this.now();
        await db.message.update({
          where: { id: messageId },
          data: { status: "SENT", sentAt, externalMessageId: res.externalMessageId || null, sendError: null },
        });
        await db.conversation.update({ where: { id: convo.id }, data: { lastMessageAt: sentAt } });
        await this.markApproval(messageId, "EXECUTED");
        try {
          await this.crm.noteOutboundReply(convo.id, opts.sender, sentAt);
        } catch (err) {
          this.log(`[inbox] could not update the lead after sending: ${errorMessage(err)}`);
        }
        return { ok: true, status: "SENT", simulated };
      } catch (err) {
        lastErr = err;
        if (err instanceof SendError) return fail(err.message);
        if (err instanceof ReplyValidationError) return fail(err.message);
        const kind = classifyPublishError(err);
        if (kind === "token") {
          await db.socialAccount.update({ where: { id: account.id }, data: { status: "EXPIRED", tokenStatus: "EXPIRED", lastError: errorMessage(err) } });
          return fail(`Meta rejected the access token for ${account.name}: ${errorMessage(err)}. Reconnect the account, then retry.`);
        }
        if (kind === "unknown_outcome") {
          return fail(`${errorMessage(err)}. The reply may or may not have been delivered — check the conversation on ${account.name} before retrying.`);
        }
        if (kind !== "retry" || attempt === SEND_RETRY_DELAYS_MS.length) break;
        await this.sleep(SEND_RETRY_DELAYS_MS[attempt]!);
      }
    }
    return fail(errorMessage(lastErr));
  }

  private async markApproval(messageId: string, status: "EXECUTED" | "FAILED", error?: string) {
    await this.prisma.approval.updateMany({
      where: { entityType: "message", entityId: messageId, status: { in: ["APPROVED", "FAILED"] } },
      data: status === "EXECUTED" ? { status, executedAt: this.now(), executionError: null } : { status, executionError: error?.slice(0, 500) ?? null },
    });
  }

  // ───────────────────────────── Comment moderation ─────────────────────────────

  private async loadComment(messageId: string) {
    const msg = await this.prisma.message.findUnique({
      where: { id: messageId },
      include: { conversation: { include: { customer: true, socialAccount: true } } },
    });
    if (!msg || msg.direction !== "INBOUND" || !msg.conversation.channel.endsWith("COMMENT")) throw new SendError("Comment not found", 404);
    if (!msg.externalMessageId) throw new SendError("This comment has no Meta id", 409);
    return msg;
  }

  private accountProblem(account: { status: string; name: string; tokenExpiresAt: Date | null }): string | null {
    if (account.status === "DISCONNECTED") return `${account.name} is disconnected. Reconnect it first.`;
    if (account.tokenExpiresAt && account.tokenExpiresAt <= this.now()) return `The access token for ${account.name} has expired. Reconnect the account first.`;
    return null;
  }

  /** Hides or unhides a comment through Meta's moderation API (reversible). `by` is "AI" or the user's id. */
  async moderateComment(messageId: string, hidden: boolean, by: string): Promise<{ ok: boolean; error?: string; simulated?: boolean }> {
    const msg = await this.loadComment(messageId);
    if (msg.isHidden === hidden) return { ok: true };
    const convo = msg.conversation;
    const account = convo.socialAccount;
    const problem = this.accountProblem(account);
    if (problem) return { ok: false, error: problem };
    const simulated = account.isMock || !account.accessTokenEncrypted || this.cfg.mode === "mock";
    try {
      const messenger = simulated ? this.mock : this.liveMessenger();
      await messenger.moderateComment({
        channel: convo.channel as "FACEBOOK_COMMENT" | "INSTAGRAM_COMMENT",
        commentId: msg.externalMessageId!,
        accessToken: simulated ? "simulated" : decryptSecret(account.accessTokenEncrypted!),
        hidden,
      });
    } catch (err) {
      if (classifyPublishError(err) === "token") {
        await this.prisma.socialAccount.update({ where: { id: account.id }, data: { status: "EXPIRED", tokenStatus: "EXPIRED", lastError: errorMessage(err) } });
      }
      return { ok: false, error: `Meta did not ${hidden ? "hide" : "unhide"} the comment: ${errorMessage(err)}` };
    }
    await this.prisma.message.update({
      where: { id: messageId },
      data: hidden ? { isHidden: true, hiddenAt: this.now(), hiddenBy: by } : { isHidden: false, hiddenAt: null, hiddenBy: null },
    });
    return { ok: true, simulated };
  }

  /**
   * Meta's Private Replies: one direct message in answer to a comment, within 7
   * days of it. Only ever sent by a person, one comment at a time — never in bulk.
   */
  async sendPrivateReply(messageId: string, text: string, userId: string): Promise<SendResult & { replyId?: string }> {
    const db = this.prisma;
    const msg = await this.loadComment(messageId);
    const convo = msg.conversation;
    const account = convo.socialAccount;
    if (msg.privateReplyAt) throw new SendError("A private reply was already sent for this comment (Meta allows one)", 409);
    if (this.now().getTime() - msg.createdAt.getTime() > PRIVATE_REPLY_WINDOW_MS) throw new SendError("Meta only allows a private reply within 7 days of the comment", 409);
    if (convo.customer.consentStatus === "WITHDRAWN" || convo.customer.consentStatus === "DENIED") throw new SendError("This customer has not agreed to be contacted", 409);
    const problem = this.accountProblem(account);
    if (problem) throw new SendError(problem, 409);
    const pageId = account.platform === "INSTAGRAM" ? account.parentExternalId : account.externalId;
    if (!pageId) throw new SendError("This Instagram account is not linked to a Facebook Page, which Meta requires for private replies", 409);

    // Claim the single private reply before calling Meta.
    const claim = await db.message.updateMany({ where: { id: messageId, privateReplyAt: null }, data: { privateReplyAt: this.now(), privateReplyById: userId } });
    if (claim.count !== 1) throw new SendError("A private reply was already sent for this comment (Meta allows one)", 409);

    const simulated = account.isMock || !account.accessTokenEncrypted || this.cfg.mode === "mock";
    try {
      const messenger = simulated ? this.mock : this.liveMessenger();
      const res = await messenger.privateReply({
        channel: convo.channel as "FACEBOOK_COMMENT" | "INSTAGRAM_COMMENT",
        commentId: msg.externalMessageId!,
        pageId,
        accessToken: simulated ? "simulated" : decryptSecret(account.accessTokenEncrypted!),
        text,
      });
      const reply = await db.message.create({
        data: {
          organizationId: convo.organizationId,
          conversationId: convo.id,
          direction: "OUTBOUND",
          senderType: "HUMAN",
          sentById: userId,
          content: text.trim(),
          status: "SENT",
          sentAt: this.now(),
          intent: "private_reply",
          aiReasoning: "Private reply: sent as a direct message, not shown publicly.",
          externalMessageId: res.externalMessageId || null,
        },
      });
      await db.conversation.update({ where: { id: convo.id }, data: { lastMessageAt: this.now() } });
      try {
        await this.crm.noteOutboundReply(convo.id, "HUMAN", this.now());
      } catch (err) {
        this.log(`[inbox] could not update the lead after a private reply: ${errorMessage(err)}`);
      }
      return { ok: true, status: "SENT", simulated, replyId: reply.id };
    } catch (err) {
      // Not sent: free the claim so a person can try again — unless the outcome is unknown.
      const kind = classifyPublishError(err);
      if (kind !== "unknown_outcome") await db.message.update({ where: { id: messageId }, data: { privateReplyAt: null, privateReplyById: null } });
      if (kind === "token") await db.socialAccount.update({ where: { id: account.id }, data: { status: "EXPIRED", tokenStatus: "EXPIRED", lastError: errorMessage(err) } });
      if (err instanceof ReplyValidationError) throw new SendError(err.message, 400);
      return {
        ok: false,
        status: "FAILED",
        error: kind === "unknown_outcome" ? `${errorMessage(err)}. It may have been delivered — check ${account.name} before trying again.` : `Meta did not send the private reply: ${errorMessage(err)}`,
      };
    }
  }

  // ───────────────────────────── Worker ─────────────────────────────

  /** Handles inbound messages the webhook did not finish (worker fallback). */
  async processPending(opts: { limit?: number; organizationId?: string } = {}): Promise<{ processed: number; actions: Record<string, number> }> {
    const since = new Date(this.now().getTime() - MAX_AUTO_AGE_MS);
    const pending = await this.prisma.message.findMany({
      where: { direction: "INBOUND", processedAt: null, createdAt: { gte: since }, ...(opts.organizationId ? { organizationId: opts.organizationId } : {}) },
      orderBy: { createdAt: "asc" },
      take: opts.limit ?? 25,
      select: { id: true },
    });
    const actions: Record<string, number> = {};
    let processed = 0;
    for (const m of pending) {
      try {
        const r = await this.runAgent(m.id);
        if (r.status === "handled" || r.status === "superseded") {
          processed++;
          const key = r.status === "superseded" ? "superseded" : (r.action ?? "none");
          actions[key] = (actions[key] ?? 0) + 1;
        }
      } catch (err) {
        this.log(`[inbox] agent failed for message ${m.id}: ${errorMessage(err)}`);
      }
    }
    return { processed, actions };
  }

  private async logRun(organizationId: string, event: string, status: "SUCCESS" | "FAILED", message: string, payload: Prisma.InputJsonValue, started: number, key = WORKFLOW_KEY) {
    try {
      const workflow = await this.prisma.automationWorkflow.findUnique({ where: { organizationId_key: { organizationId, key } }, select: { id: true } });
      await this.prisma.automationLog.create({
        data: { organizationId, workflowId: workflow?.id ?? null, event, status, message: message.slice(0, 1000), payload, durationMs: Date.now() - started },
      });
      if (workflow) await this.prisma.automationWorkflow.update({ where: { id: workflow.id }, data: { lastRunAt: this.now(), lastStatus: status } });
    } catch (err) {
      this.log(`[inbox] could not write automation log: ${errorMessage(err)}`);
    }
  }
}
