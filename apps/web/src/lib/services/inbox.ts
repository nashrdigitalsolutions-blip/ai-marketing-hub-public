import "server-only";
import { randomBytes } from "node:crypto";
import { prisma, type Prisma } from "@aimh/database";
import { classifyMessage, decideSupportAction, messagingWindow } from "@aimh/ai";
import { InboxEngine, loadBrandKnowledge, SendError } from "@aimh/inbox";
import { metaConfigFromEnv } from "@aimh/meta";
import type {
  InboxListQuery,
  SendReplyInput,
  SimulateMessageInput,
  UpdateConversationInput,
  UpdateCustomerInput,
} from "@aimh/shared";
import { errors } from "../errors";

let engine: InboxEngine | undefined;
export function inboxEngine(): InboxEngine {
  engine ??= new InboxEngine({ log: (m) => console.warn(m) });
  return engine;
}

const listInclude = {
  customer: { select: { id: true, name: true, username: true, avatarUrl: true, platform: true, isMock: true } },
  socialAccount: { select: { id: true, name: true, platform: true, isMock: true } },
  brand: { select: { id: true, name: true, primaryColor: true } },
  assignedTo: { select: { id: true, name: true } },
  messages: { orderBy: { createdAt: "desc" as const }, take: 1, where: { status: { not: "DISCARDED" as const } }, select: { content: true, direction: true, senderType: true, status: true, createdAt: true } },
  _count: { select: { messages: { where: { status: "PENDING_APPROVAL" as const } } } },
} satisfies Prisma.ConversationInclude;

type ListRow = Prisma.ConversationGetPayload<{ include: typeof listInclude }>;

function toListItem(c: ListRow) {
  const last = c.messages[0];
  return {
    id: c.id,
    channel: c.channel,
    mode: c.mode,
    status: c.status,
    priority: c.priority,
    subject: c.subject,
    lastIntent: c.lastIntent,
    escalationReason: c.escalationReason,
    unreadCount: c.unreadCount,
    lastMessageAt: c.lastMessageAt.toISOString(),
    isMock: c.isMock,
    pendingApprovals: c._count.messages,
    customer: c.customer,
    account: c.socialAccount,
    brand: c.brand,
    assignedTo: c.assignedTo,
    lastMessage: last
      ? { text: last.content.slice(0, 160), direction: last.direction, senderType: last.senderType, status: last.status, at: last.createdAt.toISOString() }
      : null,
  };
}
export type ConversationListItem = ReturnType<typeof toListItem>;

function viewWhere(view: InboxListQuery["view"], userId: string): Prisma.ConversationWhereInput {
  switch (view) {
    case "needs_reply":
      return { status: { in: ["OPEN", "ESCALATED"] }, unreadCount: { gt: 0 } };
    case "pending":
      return { messages: { some: { status: "PENDING_APPROVAL" } } };
    case "escalated":
      return { status: "ESCALATED" };
    case "resolved":
      return { status: "RESOLVED" };
    case "mine":
      return { assignedToId: userId, status: { not: "RESOLVED" } };
    default:
      return {};
  }
}

export async function listConversations(organizationId: string, userId: string, q: InboxListQuery) {
  const where: Prisma.ConversationWhereInput = {
    organizationId,
    ...(q.brandId ? { brandId: q.brandId } : {}),
    ...(q.accountId ? { socialAccountId: q.accountId } : {}),
    ...(q.channel ? { channel: q.channel } : {}),
    ...(q.mode ? { mode: q.mode } : {}),
    ...viewWhere(q.view, userId),
    ...(q.q
      ? {
          OR: [
            { customer: { name: { contains: q.q, mode: "insensitive" } } },
            { customer: { username: { contains: q.q, mode: "insensitive" } } },
            { messages: { some: { content: { contains: q.q, mode: "insensitive" } } } },
          ],
        }
      : {}),
  };
  const rows = await prisma.conversation.findMany({
    where,
    include: listInclude,
    orderBy: [{ lastMessageAt: "desc" }, { id: "desc" }],
    take: q.limit + 1,
    ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > q.limit;
  const items = rows.slice(0, q.limit).map(toListItem);
  return { conversations: items, nextCursor: hasMore ? items[items.length - 1]!.id : null };
}

/** Counts for the inbox tabs (scoped to a brand when one is selected). */
export async function inboxCounts(organizationId: string, userId: string, brandId?: string | null) {
  const base: Prisma.ConversationWhereInput = { organizationId, ...(brandId ? { brandId } : {}) };
  const [all, needsReply, pending, escalated, resolved, mine] = await Promise.all(
    (["all", "needs_reply", "pending", "escalated", "resolved", "mine"] as const).map((v) => prisma.conversation.count({ where: { ...base, ...viewWhere(v, userId) } })),
  );
  return { all, needs_reply: needsReply, pending, escalated, resolved, mine };
}

async function findConversation(organizationId: string, id: string) {
  const c = await prisma.conversation.findFirst({ where: { id, organizationId }, include: { customer: true, socialAccount: true } });
  if (!c) throw errors.notFound("Conversation not found");
  return c;
}

export async function getConversation(organizationId: string, id: string) {
  const c = await prisma.conversation.findFirst({
    where: { id, organizationId },
    include: {
      customer: true,
      socialAccount: { select: { id: true, name: true, platform: true, isMock: true, status: true, username: true } },
      brand: { select: { id: true, name: true, primaryColor: true } },
      assignedTo: { select: { id: true, name: true } },
      messages: { orderBy: { createdAt: "asc" }, take: 300 },
    },
  });
  if (!c) throw errors.notFound("Conversation not found");

  const approvalIds = c.messages.filter((m) => m.status === "PENDING_APPROVAL").map((m) => m.id);
  const sentByIds = [...new Set(c.messages.map((m) => m.sentById).filter((x): x is string => Boolean(x)))];
  const [approvals, senders, otherConversations, leads] = await Promise.all([
    approvalIds.length
      ? prisma.approval.findMany({ where: { organizationId, entityType: "message", entityId: { in: approvalIds }, status: "PENDING" }, select: { id: true, entityId: true, riskLevel: true } })
      : [],
    sentByIds.length ? prisma.user.findMany({ where: { id: { in: sentByIds }, organizationId }, select: { id: true, name: true } }) : [],
    prisma.conversation.findMany({
      where: { organizationId, customerId: c.customerId, id: { not: c.id } },
      select: { id: true, channel: true, status: true, lastMessageAt: true, lastIntent: true },
      orderBy: { lastMessageAt: "desc" },
      take: 5,
    }),
    prisma.lead.findMany({
      where: { organizationId, customerId: c.customerId },
      select: { id: true, name: true, status: true, category: true, score: true, productInterest: true },
      orderBy: { updatedAt: "desc" },
      take: 5,
    }),
  ]);
  const approvalByMessage = new Map(approvals.map((a) => [a.entityId!, a]));
  const senderName = new Map(senders.map((s) => [s.id, s.name]));
  const now = new Date();

  return {
    id: c.id,
    channel: c.channel,
    mode: c.mode,
    status: c.status,
    priority: c.priority,
    subject: c.subject,
    lastIntent: c.lastIntent,
    escalationReason: c.escalationReason,
    unreadCount: c.unreadCount,
    isMock: c.isMock,
    lastInboundAt: c.lastInboundAt?.toISOString() ?? null,
    lastMessageAt: c.lastMessageAt.toISOString(),
    brand: c.brand,
    account: c.socialAccount,
    assignedTo: c.assignedTo,
    window: {
      ai: serializeWindow(messagingWindow(c.channel, c.lastInboundAt, now, "AI")),
      human: serializeWindow(messagingWindow(c.channel, c.lastInboundAt, now, "HUMAN")),
    },
    customer: {
      id: c.customer.id,
      name: c.customer.name,
      username: c.customer.username,
      platform: c.customer.platform,
      email: c.customer.email,
      phone: c.customer.phone,
      avatarUrl: c.customer.avatarUrl,
      consentStatus: c.customer.consentStatus,
      tags: c.customer.tags,
      notes: c.customer.notes,
      isMock: c.customer.isMock,
      createdAt: c.customer.createdAt.toISOString(),
    },
    otherConversations: otherConversations.map((o) => ({ ...o, lastMessageAt: o.lastMessageAt.toISOString() })),
    leads,
    messages: c.messages
      .filter((m) => m.status !== "DISCARDED")
      .map((m) => ({
        id: m.id,
        direction: m.direction,
        senderType: m.senderType,
        content: m.content,
        status: m.status,
        intent: m.intent,
        sentiment: m.sentiment,
        aiConfidence: m.aiConfidence,
        aiReasoning: m.aiReasoning,
        aiSimulated: m.aiSimulated,
        aiFlags: m.aiFlags,
        sendError: m.sendError,
        sentBy: m.sentById ? (senderName.get(m.sentById) ?? "Team member") : null,
        sentAt: m.sentAt?.toISOString() ?? null,
        createdAt: m.createdAt.toISOString(),
        approval: approvalByMessage.get(m.id) ? { id: approvalByMessage.get(m.id)!.id, riskLevel: approvalByMessage.get(m.id)!.riskLevel } : null,
      })),
  };
}
export type ConversationDetail = Awaited<ReturnType<typeof getConversation>>;

function serializeWindow(w: ReturnType<typeof messagingWindow>) {
  return { kind: w.kind, open: w.open, closesAt: w.closesAt?.toISOString() ?? null };
}

export async function markRead(organizationId: string, id: string) {
  const res = await prisma.conversation.updateMany({ where: { id, organizationId }, data: { unreadCount: 0 } });
  if (res.count === 0) throw errors.notFound("Conversation not found");
}

export async function updateConversation(organizationId: string, id: string, input: UpdateConversationInput) {
  const c = await findConversation(organizationId, id);
  const data: Prisma.ConversationUncheckedUpdateInput = {};
  if (input.assignedToId !== undefined) {
    if (input.assignedToId) {
      const user = await prisma.user.findFirst({ where: { id: input.assignedToId, organizationId, status: "ACTIVE", role: { not: "VIEWER" } }, select: { id: true } });
      if (!user) throw errors.badRequest("That team member is not in this workspace");
    }
    data.assignedToId = input.assignedToId;
  }
  if (input.priority !== undefined) data.priority = input.priority;
  if (input.mode !== undefined) {
    data.mode = input.mode;
    // Handing back to the AI ends the escalation; the AI answers the next message.
    if (input.mode === "AI" && c.status === "ESCALATED" && input.status === undefined) data.status = "OPEN";
    if (input.mode === "AI") data.escalationReason = null;
  }
  if (input.status !== undefined) {
    data.status = input.status;
    if (input.status === "RESOLVED") data.unreadCount = 0;
    if (input.status === "ESCALATED") {
      data.mode = "HUMAN";
      data.priority = input.priority ?? Math.max(c.priority, 2);
      data.escalationReason = c.escalationReason ?? "Escalated by a team member";
    }
  }
  await prisma.conversation.update({ where: { id: c.id }, data });
  return getConversation(organizationId, id);
}

function sendFailure(err: unknown): never {
  if (err instanceof SendError) {
    if (err.status === 404) throw errors.notFound(err.message);
    if (err.status === 409) throw errors.conflict(err.message);
    if (err.status === 503) throw errors.serviceUnavailable(err.message);
    throw errors.badRequest(err.message);
  }
  throw err;
}

/** A team member's reply. Allowed within 24h, or up to 7 days with Meta's HUMAN_AGENT tag. */
export async function sendHumanReply(organizationId: string, userId: string, id: string, input: SendReplyInput) {
  const c = await findConversation(organizationId, id);
  const window = messagingWindow(c.channel, c.lastInboundAt, new Date(), "HUMAN");
  if (!window.open) {
    throw errors.conflict(
      c.lastInboundAt
        ? "Meta only allows replies within 7 days of the customer's last message. You can reply once the customer writes again."
        : "This customer has not messaged you, so Meta does not allow starting a conversation.",
    );
  }
  if (input.fromDraftId) {
    const draft = await prisma.message.findFirst({ where: { id: input.fromDraftId, conversationId: c.id, direction: "OUTBOUND", status: { in: ["DRAFT", "PENDING_APPROVAL"] } } });
    if (draft) {
      await prisma.message.update({ where: { id: draft.id }, data: { status: "DISCARDED" } });
      await prisma.approval.updateMany({
        where: { organizationId, entityType: "message", entityId: draft.id, status: "PENDING" },
        data: { status: "EXPIRED", decidedById: userId, decidedAt: new Date(), decisionNote: "A team member sent their own reply instead." },
      });
    }
  }
  const message = await prisma.message.create({
    data: { organizationId, conversationId: c.id, direction: "OUTBOUND", senderType: "HUMAN", content: input.text, status: "DRAFT", sentById: userId },
  });
  let result;
  try {
    result = await inboxEngine().send(message.id, { sender: "HUMAN" });
  } catch (err) {
    sendFailure(err);
  }
  await prisma.conversation.update({
    where: { id: c.id },
    data: { unreadCount: 0, ...(c.status === "PENDING" ? { status: "OPEN" as const } : {}), ...(c.assignedToId ? {} : { assignedToId: userId }) },
  });
  return { messageId: message.id, ...result, conversation: await getConversation(organizationId, id) };
}

async function findReply(organizationId: string, messageId: string) {
  const m = await prisma.message.findFirst({
    where: { id: messageId, organizationId, direction: "OUTBOUND" },
    include: { conversation: { select: { id: true, status: true } } },
  });
  if (!m) throw errors.notFound("Reply not found");
  return m;
}

/** Approves an AI draft (optionally edited) and sends it. */
export async function approveReply(organizationId: string, userId: string, messageId: string, text?: string) {
  const m = await findReply(organizationId, messageId);
  if (m.status !== "PENDING_APPROVAL" && m.status !== "DRAFT") throw errors.conflict("Only pending AI drafts can be approved");
  const edited = text !== undefined && text.trim() !== m.content.trim();
  await prisma.message.update({
    where: { id: m.id },
    data: {
      ...(edited ? { content: text!.trim(), aiFlags: { push: "Edited by a team member before sending" } } : {}),
      sentById: userId,
    },
  });
  const decided = await prisma.approval.updateMany({
    where: { organizationId, entityType: "message", entityId: m.id, status: "PENDING" },
    data: { status: "APPROVED", decidedById: userId, decidedAt: new Date(), ...(edited ? { decisionNote: "Edited before approval" } : {}) },
  });
  if (m.status === "DRAFT" && decided.count === 0) {
    // An escalation suggestion has no approval record; create one for the audit trail.
    const c = await prisma.conversation.findUniqueOrThrow({ where: { id: m.conversationId }, select: { brandId: true, socialAccountId: true } });
    await prisma.approval.create({
      data: {
        organizationId,
        brandId: c.brandId,
        socialAccountId: c.socialAccountId,
        type: "AI_REPLY",
        status: "APPROVED",
        riskLevel: "MEDIUM",
        title: "AI suggestion sent by a team member",
        summary: (edited ? text! : m.content).slice(0, 500),
        aiReasoning: m.aiReasoning,
        requestedByAgent: "Support Agent",
        entityType: "message",
        entityId: m.id,
        decidedById: userId,
        decidedAt: new Date(),
        payload: { conversationId: m.conversationId, messageId: m.id },
      },
    });
  }
  let result;
  try {
    // Edited drafts are the team member's words; untouched drafts are the AI's (24h window only).
    result = await inboxEngine().send(m.id, { sender: edited ? "HUMAN" : "AI" });
  } catch (err) {
    sendFailure(err);
  }
  if (result.ok) {
    await prisma.conversation.update({
      where: { id: m.conversationId },
      data: { unreadCount: 0, ...(m.conversation.status === "PENDING" ? { status: "RESOLVED" as const } : {}) },
    });
  }
  return { messageId: m.id, ...result, conversation: await getConversation(organizationId, m.conversationId) };
}

export async function rejectReply(organizationId: string, userId: string, messageId: string, note?: string | null) {
  const m = await findReply(organizationId, messageId);
  if (m.status !== "PENDING_APPROVAL" && m.status !== "DRAFT") throw errors.conflict("Only pending AI drafts can be rejected");
  await prisma.message.update({ where: { id: m.id }, data: { status: "DISCARDED" } });
  await prisma.approval.updateMany({
    where: { organizationId, entityType: "message", entityId: m.id, status: "PENDING" },
    data: { status: "REJECTED", decidedById: userId, decidedAt: new Date(), decisionNote: note ?? null },
  });
  if (m.conversation.status === "PENDING") await prisma.conversation.update({ where: { id: m.conversationId }, data: { status: "OPEN" } });
  return getConversation(organizationId, m.conversationId);
}

export async function retryReply(organizationId: string, messageId: string) {
  const m = await findReply(organizationId, messageId);
  if (m.status !== "FAILED") throw errors.conflict("Only failed replies can be retried");
  let result;
  try {
    result = await inboxEngine().send(m.id, { sender: m.senderType === "HUMAN" || m.aiFlags.some((f) => f.startsWith("Edited")) ? "HUMAN" : "AI" });
  } catch (err) {
    sendFailure(err);
  }
  return { messageId: m.id, ...result, conversation: await getConversation(organizationId, m.conversationId) };
}

/** Drafts a reply to the customer's latest message without saving or sending it. */
export async function suggestReply(organizationId: string, id: string) {
  const c = await findConversation(organizationId, id);
  const last = await prisma.message.findFirst({ where: { conversationId: c.id, direction: "INBOUND" }, orderBy: { createdAt: "desc" } });
  if (!last) throw errors.conflict("The customer has not written anything yet");
  const knowledge = await loadBrandKnowledge(prisma, organizationId, c.brandId);
  if (!knowledge) throw errors.notFound("Brand not found");
  const setting = await prisma.aiAgentSetting.findUnique({ where: { brandId_agentType: { brandId: c.brandId, agentType: "SUPPORT" } } });
  const classification = classifyMessage(last.content, knowledge.products);
  const history = await prisma.message.findMany({
    where: { conversationId: c.id, createdAt: { lt: last.createdAt }, status: { in: ["RECEIVED", "SENT"] } },
    orderBy: { createdAt: "desc" },
    take: 12,
    select: { direction: true, content: true },
  });
  const { draft, simulated, notice } = await inboxEngine().draftReply({
    text: last.content,
    classification,
    knowledge,
    history: history.reverse().map((h) => ({ from: h.direction === "INBOUND" ? "customer" : "brand", text: h.content })),
    channel: c.channel,
    customerName: c.customer.name,
    instructions: setting?.instructions ?? null,
    model: setting?.model,
    temperature: setting?.temperature,
    forceMock: setting?.provider === "MOCK",
  });
  const decision = decideSupportAction({
    message: last.content,
    classification,
    draft,
    grounding: knowledge.grounding,
    settings: { isEnabled: true, autoExecute: false, confidenceThreshold: setting?.confidenceThreshold ?? 0.85 },
    mode: "AI",
    windowOpen: true,
    consent: c.customer.consentStatus,
  });
  return {
    reply: draft.reply,
    intent: decision.intent,
    confidence: decision.confidence,
    flags: decision.flags,
    reasoning: [draft.reason, ...(notice ? [notice] : [])].filter(Boolean).join(" · "),
    escalationReason: decision.escalationReason,
    simulated,
  };
}

export async function updateCustomer(organizationId: string, id: string, input: UpdateCustomerInput) {
  const c = await prisma.customer.findFirst({ where: { id, organizationId } });
  if (!c) throw errors.notFound("Customer not found");
  const data: Prisma.CustomerUpdateInput = {};
  for (const k of ["name", "email", "phone", "notes"] as const) if (input[k] !== undefined) data[k] = input[k];
  if (input.consentStatus) data.consentStatus = input.consentStatus;
  if (input.tags) data.tags = [...new Set(input.tags.map((t) => t.toLowerCase()))];
  return prisma.customer.update({ where: { id: c.id }, data });
}

/**
 * Mock Social API: a pretend customer message, processed exactly like a real
 * webhook. Only works on simulated accounts (or in META_MODE=mock), so a test
 * reply is never sent to a real Instagram or Facebook user.
 */
export async function simulateIncoming(organizationId: string, input: SimulateMessageInput) {
  const account = await prisma.socialAccount.findFirst({ where: { id: input.socialAccountId, organizationId } });
  if (!account) throw errors.notFound("Account not found");
  if (account.status === "DISCONNECTED") throw errors.conflict(`${account.name} is disconnected`);
  if (!account.isMock && metaConfigFromEnv().mode !== "mock") {
    throw errors.badRequest("Test messages can only be simulated on simulated accounts, so nothing is sent to real customers.");
  }
  const isInstagram = account.platform === "INSTAGRAM";
  if (isInstagram !== input.channel.startsWith("INSTAGRAM")) {
    throw errors.badRequest(`${account.name} is ${isInstagram ? "an Instagram" : "a Facebook"} account; choose a matching channel.`);
  }

  const slug = input.customerName.toLowerCase().replace(/[^a-z0-9]+/g, ".").replace(/^\.|\.$/g, "") || "customer";
  const senderId = `sim_${account.platform.toLowerCase()}_${slug}`;
  const isComment = input.channel.endsWith("COMMENT");
  const rand = randomBytes(6).toString("hex");
  const latestPost = isComment
    ? await prisma.postPublication.findFirst({
        where: { organizationId, socialAccountId: account.id, status: "PUBLISHED", externalPostId: { not: null } },
        orderBy: { publishedAt: "desc" },
        select: { externalPostId: true },
      })
    : null;

  const ingest = await inboxEngine().ingest(
    {
      platform: account.platform,
      channel: input.channel,
      accountExternalId: account.externalId,
      senderId,
      senderName: input.customerName,
      senderUsername: isInstagram ? slug : null,
      threadId: isComment ? `sim_comment_${rand}` : senderId,
      externalMessageId: `sim_msg_${rand}`,
      text: input.text,
      timestamp: new Date(),
      postId: latestPost?.externalPostId ?? null,
    },
    { socialAccountId: account.id, isMock: true },
  );
  if (ingest.status !== "created") throw errors.conflict("The test message could not be stored");
  const agent = await inboxEngine().runAgent(ingest.messageId!);
  return { conversationId: ingest.conversationId!, messageId: ingest.messageId!, agent };
}
