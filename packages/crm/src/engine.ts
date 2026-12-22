/**
 * CRM engine: the lead agent's database side.
 *
 * - captureFromMessage: creates or updates a lead from a customer's DM or
 *   comment (only when it shows buying interest), rescoring it and creating a
 *   follow-up task and notification when it turns hot.
 * - noteOutboundReply: marks a new lead as contacted once the brand replies.
 * - rescore / processFollowUps: keep scores fresh and turn due follow-ups into tasks.
 *
 * Everything is scoped by organization; nothing here sends a message.
 */
import { prisma as defaultPrisma, Prisma, type PrismaClient, type LeadCategory, type LeadSource, type LeadStatus } from "@aimh/database";
import { extractLeadDetails } from "./extract";
import { followUpDueAt, followUpTitle, taskPriority } from "./followup";
import { isClosedStatus, isForward } from "./pipeline";
import { emptySignals, parseSignals, scoreLead, type LeadScore, type LeadSignals } from "./scoring";

export const LEAD_WORKFLOW_KEY = "lead-generation";
export const FOLLOW_UP_WORKFLOW_KEY = "lead-follow-up";

/** Intents that show interest in buying; only these start a new lead. */
export const LEAD_INTENTS = new Set(["buying_intent", "price_inquiry", "availability", "shipping_inquiry", "product_question"]);

const DISCOUNT = /\bdiscount|\bdiscounted|best price|last price|final price|less price|lower price|\bconcession|\bkam (kar|kr|ho)|\bkum (kar|kr)|\brate kam|\bsasta|\bdeal (do|de|dein)|رعایت|ڈسکاؤنٹ|کم کر/i;

export interface CaptureInput {
  organizationId: string;
  brandId: string;
  socialAccountId: string | null;
  conversationId: string;
  channel: "INSTAGRAM_DM" | "MESSENGER" | "FACEBOOK_COMMENT" | "INSTAGRAM_COMMENT";
  conversationAssigneeId: string | null;
  customer: {
    id: string;
    name: string | null;
    username: string | null;
    email: string | null;
    phone: string | null;
    consentStatus: "UNKNOWN" | "GRANTED" | "DENIED" | "WITHDRAWN";
    isMock: boolean;
  };
  text: string;
  intent: string;
  topics: string[];
  sentiment: "positive" | "neutral" | "negative";
  products: { name: string; stockState: "ok" | "low" | "out" }[];
  at: Date;
}

export interface CaptureResult {
  leadId: string;
  created: boolean;
  score: number;
  category: LeadCategory;
  becameHot: boolean;
  statusChanged: LeadStatus | null;
  taskId: string | null;
}

export interface CrmDeps {
  prisma?: PrismaClient;
  now?: () => Date;
  log?: (msg: string) => void;
}

type Db = PrismaClient | Prisma.TransactionClient;

function sourceFor(channel: CaptureInput["channel"]): LeadSource {
  if (channel === "INSTAGRAM_DM") return "INSTAGRAM_DM";
  if (channel === "MESSENGER") return "MESSENGER";
  return "COMMENT";
}

function errorMessage(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, 500);
}

export class CrmEngine {
  readonly prisma: PrismaClient;
  private readonly now: () => Date;
  private readonly log: (msg: string) => void;

  constructor(deps: CrmDeps = {}) {
    this.prisma = deps.prisma ?? defaultPrisma;
    this.now = deps.now ?? (() => new Date());
    this.log = deps.log ?? ((m) => console.warn(m));
  }

  private async leadSetting(brandId: string) {
    const s = await this.prisma.aiAgentSetting.findUnique({ where: { brandId_agentType: { brandId, agentType: "LEAD" } } });
    return { isEnabled: s?.isEnabled ?? true, autoExecute: s?.autoExecute ?? false };
  }

  /** The open (not won or lost) lead for a customer of a brand, if any. */
  private openLeadFor(db: Db, organizationId: string, brandId: string, customerId: string) {
    return db.lead.findFirst({
      where: { organizationId, brandId, customerId, status: { notIn: ["WON", "LOST"] } },
      orderBy: { updatedAt: "desc" },
    });
  }

  /**
   * Called for every classified customer message. Returns null when the
   * message isn't lead-worthy, the lead agent is off, or it is spam.
   */
  async captureFromMessage(input: CaptureInput): Promise<CaptureResult | null> {
    if (input.intent === "spam") return null;
    const setting = await this.leadSetting(input.brandId);
    if (!setting.isEnabled) return null;

    const details = extractLeadDetails(input.text);
    const interested = [input.intent, ...input.topics].some((i) => LEAD_INTENTS.has(i));
    const db = this.prisma;
    const existing = await this.openLeadFor(db, input.organizationId, input.brandId, input.customer.id);
    // A lead is only started by a buying signal; small talk or a complaint alone isn't a lead.
    if (!existing && !interested) return null;

    const signals: LeadSignals = existing ? parseSignals(existing.signals) : emptySignals();
    for (const i of new Set([input.intent, ...input.topics])) {
      if (LEAD_INTENTS.has(i)) signals.intents[i] = (signals.intents[i] ?? 0) + 1;
    }
    signals.messageCount += 1;
    if (details.urgency) signals.urgency = details.urgency;
    if (details.quantity) signals.quantity = details.quantity;
    if (DISCOUNT.test(input.text)) signals.askedDiscount = true;
    if (input.sentiment === "negative" || input.intent === "complaint" || input.intent === "refund_request") signals.negative = true;

    const product = input.products[0];
    const name = existing?.name ?? input.customer.name ?? input.customer.username ?? "Instagram customer";
    // Contact details are kept only when the customer gave them; existing values are never overwritten by the AI.
    const email = existing?.email ?? details.email ?? input.customer.email ?? null;
    const phone = existing?.phone ?? details.phone ?? input.customer.phone ?? null;
    const budget = details.budget ?? existing?.budget ?? null;
    const timeframe = details.timeframe ?? existing?.purchaseTimeframe ?? null;
    const productInterest = product?.name ?? existing?.productInterest ?? null;
    const inStock = product ? product.stockState !== "out" : null;
    const status = (existing?.status ?? "NEW") as LeadStatus;

    const openOpps = existing ? await db.salesOpportunity.count({ where: { leadId: existing.id, stage: { notIn: ["WON", "LOST"] } } }) : 0;
    const scored = scoreLead({
      signals,
      hasPhone: !!phone,
      hasEmail: !!email,
      hasBudget: !!budget,
      hasProductInterest: !!productInterest,
      inStock,
      lastInteractionAt: input.at,
      consent: input.customer.consentStatus,
      status,
      hasOpenOpportunity: openOpps > 0,
      now: input.at,
    });

    // With auto-qualify on, the lead agent may move a hot lead forward to Qualified.
    let nextStatus: LeadStatus = status;
    const strongSignal = !!phone || signals.urgency === "now" || signals.urgency === "week" || (signals.intents.buying_intent ?? 0) > 0;
    if (setting.autoExecute && scored.category === "HOT" && strongSignal && isForward(status, "QUALIFIED")) nextStatus = "QUALIFIED";

    const assigneeId = existing?.assignedToId ?? (await this.validAssignee(input.organizationId, input.conversationAssigneeId));
    const becameHot = scored.category === "HOT" && existing?.category !== "HOT";

    const data = {
      name,
      email,
      phone,
      budget,
      purchaseTimeframe: timeframe,
      productInterest,
      score: scored.score,
      category: scored.category,
      scoreBreakdown: scored.breakdown as unknown as Prisma.InputJsonValue,
      signals: signals as unknown as Prisma.InputJsonValue,
      scoredAt: input.at,
      lastInteractionAt: input.at,
      consentStatus: input.customer.consentStatus,
      status: nextStatus,
      conversationId: input.conversationId,
    };

    const result = await db.$transaction(async (tx) => {
      const lead = existing
        ? await tx.lead.update({ where: { id: existing.id }, data: { ...data, assignedToId: assigneeId } })
        : await tx.lead.create({
            data: {
              ...data,
              organizationId: input.organizationId,
              brandId: input.brandId,
              socialAccountId: input.socialAccountId,
              customerId: input.customer.id,
              assignedToId: assigneeId,
              source: sourceFor(input.channel),
              isMock: input.customer.isMock,
            },
          });

      const captured = Object.entries({ phone: details.phone, email: details.email, budget: details.budget, timeframe: details.timeframe, quantity: details.quantity })
        .filter(([, v]) => v !== undefined)
        .map(([k]) => k);
      if (!existing) {
        await this.activity(tx, lead.organizationId, lead.id, "CREATED", "AI", null, `Lead created by the lead agent from a ${input.channel.includes("COMMENT") ? "comment" : "DM"} (${input.intent.replace(/_/g, " ")})`, {
          messageIntent: input.intent,
          score: scored.score,
        });
      } else {
        const changes: string[] = [];
        if (existing.score !== scored.score) changes.push(`score ${existing.score} → ${scored.score}`);
        if (existing.productInterest !== productInterest && productInterest) changes.push(`interest: ${productInterest}`);
        if (captured.length) changes.push(`captured ${captured.join(", ")}`);
        if (changes.length) {
          await this.activity(tx, lead.organizationId, lead.id, "AI_UPDATE", "AI", null, `New message (${input.intent.replace(/_/g, " ")}): ${changes.join("; ")}`, {
            messageIntent: input.intent,
            captured,
          });
        }
      }
      if (existing && existing.category !== scored.category) {
        await this.activity(tx, lead.organizationId, lead.id, "SCORE_CHANGE", "AI", null, `Category changed ${existing.category} → ${scored.category} (score ${scored.score})`, {
          from: existing.category,
          to: scored.category,
        });
      }
      if (nextStatus !== status) {
        await this.activity(tx, lead.organizationId, lead.id, "STATUS_CHANGE", "AI", null, `Auto-qualified by the lead agent (${status} → ${nextStatus})`, { from: status, to: nextStatus });
      }
      if (signals.askedDiscount && !(existing && parseSignals(existing.signals).askedDiscount)) {
        await this.activity(tx, lead.organizationId, lead.id, "AI_UPDATE", "AI", null, "Customer asked for a discount. The AI does not offer discounts; a person decides.", {});
      }
      return lead;
    });

    let taskId: string | null = null;
    if (becameHot) {
      taskId = await this.ensureFollowUp(result.id, "AI", input.at);
      await this.notifyLead(result.id, "lead.hot", `Hot lead: ${result.name}`, `${productInterest ? `Interested in ${productInterest}. ` : ""}Score ${scored.score}.`);
    } else if (!existing) {
      // New warm/cold leads get a follow-up date but no task until it is due.
      await db.lead.update({ where: { id: result.id }, data: { nextFollowUpAt: followUpDueAt(scored.category, input.at) } });
    }

    await this.logRun(input.organizationId, LEAD_WORKFLOW_KEY, existing ? "lead.updated" : "lead.created", "SUCCESS", `${existing ? "Updated" : "Created"} lead ${result.name} — ${scored.category} (${scored.score})`, {
      leadId: result.id,
      conversationId: input.conversationId,
      score: scored.score,
      category: scored.category,
    });

    return {
      leadId: result.id,
      created: !existing,
      score: scored.score,
      category: scored.category,
      becameHot,
      statusChanged: nextStatus !== status ? nextStatus : null,
      taskId,
    };
  }

  /** When the brand replies in a conversation, its new lead counts as contacted. */
  async noteOutboundReply(conversationId: string, sender: "AI" | "HUMAN", at = this.now()): Promise<void> {
    const leads = await this.prisma.lead.findMany({ where: { conversationId, status: "NEW" }, select: { id: true, organizationId: true, brandId: true } });
    for (const lead of leads) {
      const setting = await this.leadSetting(lead.brandId);
      if (!setting.isEnabled) continue;
      const moved = await this.prisma.lead.updateMany({ where: { id: lead.id, status: "NEW" }, data: { status: "CONTACTED", lastInteractionAt: at } });
      if (moved.count) {
        await this.activity(this.prisma, lead.organizationId, lead.id, "STATUS_CHANGE", "SYSTEM", null, `Marked contacted: ${sender === "AI" ? "the AI" : "the team"} replied in the conversation`, {
          from: "NEW",
          to: "CONTACTED",
        });
      }
    }
  }

  /** Recomputes a lead's score from its stored signals and current fields. */
  async rescore(leadId: string, opts: { actorId?: string | null } = {}): Promise<LeadScore | null> {
    const lead = await this.prisma.lead.findUnique({
      where: { id: leadId },
      include: { opportunities: { where: { stage: { notIn: ["WON", "LOST"] } }, select: { id: true } } },
    });
    if (!lead) return null;
    const now = this.now();
    const scored = await this.computeScore(lead, lead.opportunities.length > 0, now);
    if (scored.score !== lead.score || scored.category !== lead.category || !lead.scoredAt) {
      await this.prisma.lead.update({
        where: { id: lead.id },
        data: { score: scored.score, category: scored.category, scoreBreakdown: scored.breakdown as unknown as Prisma.InputJsonValue, scoredAt: now },
      });
      if (scored.category !== lead.category) {
        await this.activity(this.prisma, lead.organizationId, lead.id, "SCORE_CHANGE", opts.actorId ? "USER" : "SYSTEM", opts.actorId ?? null, `Category changed ${lead.category} → ${scored.category} (score ${scored.score})`, {
          from: lead.category,
          to: scored.category,
        });
      }
    } else {
      await this.prisma.lead.update({ where: { id: lead.id }, data: { scoredAt: now } });
    }
    return scored;
  }

  private async computeScore(
    lead: { signals: unknown; phone: string | null; email: string | null; budget: string | null; productInterest: string | null; brandId: string; lastInteractionAt: Date | null; consentStatus: string; status: string },
    hasOpenOpportunity: boolean,
    now: Date,
  ) {
    let inStock: boolean | null = null;
    if (lead.productInterest) {
      const product = await this.prisma.product.findFirst({
        where: { brandId: lead.brandId, name: lead.productInterest, isActive: true },
        include: { inventory: true },
      });
      if (product) inStock = product.inventory.length === 0 ? null : product.inventory.some((i) => i.quantity > 0);
    }
    return scoreLead({
      signals: parseSignals(lead.signals),
      hasPhone: !!lead.phone,
      hasEmail: !!lead.email,
      hasBudget: !!lead.budget,
      hasProductInterest: !!lead.productInterest,
      inStock,
      lastInteractionAt: lead.lastInteractionAt,
      consent: lead.consentStatus as "UNKNOWN",
      status: lead.status as "NEW",
      hasOpenOpportunity,
      now,
    });
  }

  /** Creates an open follow-up task for a lead unless one already exists. Returns its id. */
  async ensureFollowUp(leadId: string, source: "AI" | "AUTOMATION" | "MANUAL", from: Date, createdById: string | null = null): Promise<string | null> {
    const lead = await this.prisma.lead.findUnique({ where: { id: leadId } });
    if (!lead || isClosedStatus(lead.status)) return null;
    const open = await this.prisma.task.findFirst({ where: { leadId, status: "OPEN" }, select: { id: true } });
    if (open) return open.id;
    const dueAt = lead.nextFollowUpAt && lead.nextFollowUpAt < followUpDueAt(lead.category, from) && source === "AUTOMATION" ? lead.nextFollowUpAt : followUpDueAt(lead.category, from);
    const task = await this.prisma.task.create({
      data: {
        organizationId: lead.organizationId,
        brandId: lead.brandId,
        leadId: lead.id,
        assignedToId: lead.assignedToId,
        createdById,
        title: followUpTitle(lead.name, lead.category, lead.productInterest),
        dueAt,
        priority: taskPriority(lead.category),
        source,
      },
    });
    await this.prisma.lead.update({ where: { id: lead.id }, data: { nextFollowUpAt: dueAt } });
    await this.activity(this.prisma, lead.organizationId, lead.id, "TASK", source === "MANUAL" ? "USER" : source === "AI" ? "AI" : "SYSTEM", createdById, `Follow-up task created: ${task.title}`, {
      taskId: task.id,
      dueAt: dueAt.toISOString(),
    });
    return task.id;
  }

  /** Notifies the lead's assignee, or the brand's managers when nobody is assigned. */
  async notifyLead(leadId: string, type: string, title: string, body: string): Promise<number> {
    const lead = await this.prisma.lead.findUnique({ where: { id: leadId }, select: { id: true, organizationId: true, assignedToId: true } });
    if (!lead) return 0;
    const userIds = lead.assignedToId ? [lead.assignedToId] : await this.managerIds(lead.organizationId);
    return this.notify(lead.organizationId, userIds, { type, title, body, href: `/leads?lead=${lead.id}`, entityType: "lead", entityId: lead.id });
  }

  async notify(
    organizationId: string,
    userIds: string[],
    n: { type: string; title: string; body?: string | null; href?: string | null; entityType?: string | null; entityId?: string | null },
  ): Promise<number> {
    const ids = [...new Set(userIds)];
    if (!ids.length) return 0;
    const res = await this.prisma.notification.createMany({
      data: ids.map((userId) => ({
        organizationId,
        userId,
        type: n.type,
        title: n.title.slice(0, 200),
        body: n.body?.slice(0, 500) ?? null,
        href: n.href ?? null,
        entityType: n.entityType ?? null,
        entityId: n.entityId ?? null,
      })),
    });
    return res.count;
  }

  async managerIds(organizationId: string): Promise<string[]> {
    const users = await this.prisma.user.findMany({
      where: { organizationId, status: "ACTIVE", role: { in: ["OWNER", "ADMIN", "MANAGER"] } },
      select: { id: true },
    });
    return users.map((u) => u.id);
  }

  private async validAssignee(organizationId: string, userId: string | null): Promise<string | null> {
    if (!userId) return null;
    const u = await this.prisma.user.findFirst({ where: { id: userId, organizationId, status: "ACTIVE", role: { not: "VIEWER" } }, select: { id: true } });
    return u?.id ?? null;
  }

  async activity(
    db: Db,
    organizationId: string,
    leadId: string,
    type: "CREATED" | "NOTE" | "STATUS_CHANGE" | "SCORE_CHANGE" | "ASSIGNMENT" | "AI_UPDATE" | "MESSAGE" | "TASK" | "OPPORTUNITY",
    actorType: "USER" | "AI" | "SYSTEM",
    actorId: string | null,
    summary: string,
    data: Record<string, unknown>,
  ) {
    return db.leadActivity.create({
      data: { organizationId, leadId, type, actorType, actorId, summary: summary.slice(0, 1000), data: data as Prisma.InputJsonValue, createdAt: this.now() },
    });
  }

  /**
   * Scheduled sweep ("Lead follow-up task creation"): leads whose follow-up is
   * due get a task and a notification; stale scores are refreshed.
   */
  async processFollowUps(opts: { limit?: number; organizationId?: string } = {}): Promise<{ tasksCreated: number; rescored: number }> {
    const now = this.now();
    const limit = opts.limit ?? 100;
    const paused = await this.prisma.automationWorkflow.findMany({
      where: { key: FOLLOW_UP_WORKFLOW_KEY, isActive: false, ...(opts.organizationId ? { organizationId: opts.organizationId } : {}) },
      select: { organizationId: true },
    });
    const skipOrgs = paused.map((p) => p.organizationId);
    const orgFilter = { ...(opts.organizationId ? { organizationId: opts.organizationId } : {}), ...(skipOrgs.length ? { NOT: { organizationId: { in: skipOrgs } } } : {}) };

    const due = await this.prisma.lead.findMany({
      where: { ...orgFilter, status: { notIn: ["WON", "LOST"] }, nextFollowUpAt: { lte: now }, tasks: { none: { status: "OPEN" } } },
      orderBy: { nextFollowUpAt: "asc" },
      take: limit,
      select: { id: true, organizationId: true, name: true, category: true },
    });
    let tasksCreated = 0;
    const perOrg = new Map<string, number>();
    for (const lead of due) {
      try {
        const taskId = await this.ensureFollowUp(lead.id, "AUTOMATION", now);
        if (!taskId) continue;
        tasksCreated++;
        perOrg.set(lead.organizationId, (perOrg.get(lead.organizationId) ?? 0) + 1);
        await this.notifyLead(lead.id, "task.due", `Follow up with ${lead.name}`, `${lead.category === "HOT" ? "Hot" : lead.category === "WARM" ? "Warm" : "Cold"} lead — follow-up is due.`);
      } catch (err) {
        this.log(`[crm] follow-up failed for lead ${lead.id}: ${errorMessage(err)}`);
      }
    }
    for (const [orgId, count] of perOrg) {
      await this.logRun(orgId, FOLLOW_UP_WORKFLOW_KEY, "followup.created", "SUCCESS", `Created ${count} follow-up task${count === 1 ? "" : "s"}`, { count });
    }

    // Scores decay with inactivity: refresh any open lead not scored for a day.
    const stale = await this.prisma.lead.findMany({
      where: { ...orgFilter, status: { notIn: ["WON", "LOST"] }, OR: [{ scoredAt: null }, { scoredAt: { lt: new Date(now.getTime() - 24 * 3600_000) } }] },
      take: limit,
      select: { id: true },
    });
    let rescored = 0;
    for (const l of stale) {
      try {
        await this.rescore(l.id);
        rescored++;
      } catch (err) {
        this.log(`[crm] rescore failed for lead ${l.id}: ${errorMessage(err)}`);
      }
    }
    return { tasksCreated, rescored };
  }

  private async logRun(organizationId: string, key: string, event: string, status: "SUCCESS" | "FAILED", message: string, payload: Record<string, unknown>) {
    try {
      const workflow = await this.prisma.automationWorkflow.findUnique({ where: { organizationId_key: { organizationId, key } }, select: { id: true } });
      await this.prisma.automationLog.create({
        data: { organizationId, workflowId: workflow?.id ?? null, event, status, message: message.slice(0, 1000), payload: payload as Prisma.InputJsonValue },
      });
      if (workflow) await this.prisma.automationWorkflow.update({ where: { id: workflow.id }, data: { lastRunAt: this.now(), lastStatus: status } });
    } catch (err) {
      this.log(`[crm] could not write automation log: ${errorMessage(err)}`);
    }
  }
}
