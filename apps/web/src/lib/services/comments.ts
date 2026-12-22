import "server-only";
import { prisma, type Prisma } from "@aimh/database";
import { classifyMessage } from "@aimh/ai";
import { loadBrandKnowledge, SendError } from "@aimh/inbox";
import { PRIVATE_REPLY_WINDOW_MS } from "@aimh/meta";
import { BUYER_INTENTS, COMPLAINT_INTENTS, QUESTION_INTENTS, type CommentListQuery } from "@aimh/shared";
import { errors } from "../errors";
import { inboxEngine } from "./inbox";

/**
 * Comment moderation. Comments arrive through the same webhook and AI pipeline
 * as DMs (see the inbox); this module is the comment-centred view: what each
 * comment is, how it was handled, and the actions only comments have —
 * hide/unhide and Meta's single private reply.
 */

const COMMENT_CHANNELS = ["FACEBOOK_COMMENT", "INSTAGRAM_COMMENT"] as const;

function viewWhere(view: CommentListQuery["view"]): Prisma.MessageWhereInput {
  switch (view) {
    case "needs_reply":
      return { isHidden: false, NOT: { intent: "spam" }, conversation: { status: { in: ["OPEN", "PENDING", "ESCALATED"] } } };
    case "buyers":
      return { intent: { in: [...BUYER_INTENTS] } };
    case "questions":
      return { intent: { in: [...QUESTION_INTENTS] } };
    case "complaints":
      return { intent: { in: [...COMPLAINT_INTENTS] } };
    case "spam":
      return { intent: "spam", isHidden: false };
    case "hidden":
      return { isHidden: true };
    default:
      return {};
  }
}

async function baseWhere(organizationId: string, q: Pick<CommentListQuery, "brandId" | "accountId" | "q">): Promise<Prisma.MessageWhereInput> {
  return {
    organizationId,
    direction: "INBOUND",
    conversation: {
      channel: { in: [...COMMENT_CHANNELS] },
      ...(q.brandId ? { brandId: q.brandId } : {}),
      ...(q.accountId ? { socialAccountId: q.accountId } : {}),
    },
    ...(q.q ? { OR: [{ content: { contains: q.q, mode: "insensitive" } }, { conversation: { customer: { name: { contains: q.q, mode: "insensitive" } } } }] } : {}),
  };
}

const include = {
  conversation: {
    select: {
      id: true,
      channel: true,
      status: true,
      mode: true,
      subject: true,
      externalPostId: true,
      isMock: true,
      brand: { select: { id: true, name: true, primaryColor: true } },
      socialAccount: { select: { id: true, name: true, platform: true, isMock: true } },
      customer: { select: { id: true, name: true, username: true, consentStatus: true } },
    },
  },
} satisfies Prisma.MessageInclude;
type Row = Prisma.MessageGetPayload<{ include: typeof include }>;

async function postTitles(organizationId: string, postIds: (string | null)[]) {
  const ids = [...new Set(postIds.filter((p): p is string => !!p))];
  if (!ids.length) return new Map<string, { title: string; postId: string }>();
  const pubs = await prisma.postPublication.findMany({ where: { organizationId, externalPostId: { in: ids } }, select: { externalPostId: true, post: { select: { id: true, title: true } } } });
  return new Map(pubs.map((p) => [p.externalPostId!, { title: p.post.title, postId: p.post.id }]));
}

export async function listComments(organizationId: string, q: CommentListQuery) {
  const where: Prisma.MessageWhereInput = { AND: [await baseWhere(organizationId, q), viewWhere(q.view)] };
  const [rows, total] = await Promise.all([
    prisma.message.findMany({ where, include, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (q.page - 1) * q.limit, take: q.limit }),
    prisma.message.count({ where }),
  ]);
  const convIds = [...new Set(rows.map((r) => r.conversationId))];
  const [replies, leads, posts] = await Promise.all([
    prisma.message.findMany({
      where: { conversationId: { in: convIds }, direction: "OUTBOUND", status: { not: "DISCARDED" } },
      orderBy: { createdAt: "asc" },
      select: { conversationId: true, createdAt: true, status: true, senderType: true, content: true, intent: true, aiSimulated: true },
    }),
    prisma.lead.findMany({ where: { organizationId, conversationId: { in: convIds } }, select: { id: true, conversationId: true, score: true, category: true, status: true } }),
    postTitles(organizationId, rows.map((r) => r.conversation.externalPostId)),
  ]);
  const now = Date.now();
  return {
    comments: rows.map((r) => toItem(r, replies, leads, posts, now)),
    total,
    page: q.page,
    pages: Math.max(1, Math.ceil(total / q.limit)),
  };
}

function toItem(
  r: Row,
  replies: { conversationId: string; createdAt: Date; status: string; senderType: string; content: string; intent: string | null; aiSimulated: boolean }[],
  leads: { id: string; conversationId: string | null; score: number; category: string; status: string }[],
  posts: Map<string, { title: string; postId: string }>,
  now: number,
) {
  const c = r.conversation;
  const after = replies.filter((m) => m.conversationId === r.conversationId && m.createdAt >= r.createdAt && m.intent !== "private_reply");
  const reply = after.find((m) => m.status === "SENT") ?? after.at(-1) ?? null;
  const consentOk = c.customer.consentStatus !== "WITHDRAWN" && c.customer.consentStatus !== "DENIED";
  const withinWindow = now - r.createdAt.getTime() <= PRIVATE_REPLY_WINDOW_MS;
  const post = c.externalPostId ? posts.get(c.externalPostId) : undefined;
  return {
    id: r.id,
    text: r.content,
    createdAt: r.createdAt.toISOString(),
    intent: r.intent,
    sentiment: r.sentiment,
    confidence: r.aiConfidence,
    reasoning: r.aiReasoning,
    flags: r.aiFlags,
    processed: !!r.processedAt,
    isHidden: r.isHidden,
    hiddenBy: r.hiddenBy === "AI" ? "AI" : r.hiddenBy ? "person" : null,
    hiddenAt: r.hiddenAt?.toISOString() ?? null,
    privateReplyAt: r.privateReplyAt?.toISOString() ?? null,
    canPrivateReply: !r.privateReplyAt && withinWindow && consentOk && !r.isHidden,
    privateReplyBlocked: r.privateReplyAt ? "Already sent (Meta allows one)" : !withinWindow ? "More than 7 days old" : !consentOk ? "Customer has not agreed to be contacted" : r.isHidden ? "Hidden comment" : null,
    isMock: c.isMock,
    conversation: { id: c.id, status: c.status, mode: c.mode, channel: c.channel },
    customer: { name: c.customer.name, username: c.customer.username },
    account: c.socialAccount,
    brand: c.brand,
    post: post ? { title: post.title, id: post.postId } : { title: c.subject ?? "Comment on a post", id: null },
    reply: reply ? { status: reply.status, senderType: reply.senderType, text: reply.content.slice(0, 300), simulated: reply.aiSimulated } : null,
    lead: leads.find((l) => l.conversationId === r.conversationId) ?? null,
  };
}
export type CommentItem = ReturnType<typeof toItem>;

/** Counts for the last `days` days: volume, handling, buyers, complaints, spam and the posts with most comments. */
export async function commentSummary(organizationId: string, opts: { brandId?: string | null; accountId?: string | null; days?: number } = {}) {
  const since = new Date(Date.now() - (opts.days ?? 30) * 86_400_000);
  const where: Prisma.MessageWhereInput = {
    AND: [await baseWhere(organizationId, { brandId: opts.brandId ?? undefined, accountId: opts.accountId ?? undefined }), { createdAt: { gte: since } }],
  };
  const [byIntent, hidden, hiddenByAi, privateReplies, convs, viewCounts] = await Promise.all([
    prisma.message.groupBy({ by: ["intent"], where, _count: { _all: true } }),
    prisma.message.count({ where: { AND: [where, { isHidden: true }] } }),
    prisma.message.count({ where: { AND: [where, { isHidden: true, hiddenBy: "AI" }] } }),
    prisma.message.count({ where: { AND: [where, { privateReplyAt: { not: null } }] } }),
    prisma.message.findMany({ where, select: { conversationId: true, intent: true, conversation: { select: { externalPostId: true, subject: true } } } }),
    Promise.all(
      (["needs_reply", "spam"] as const).map(async (v) => [v, await prisma.message.count({ where: { AND: [await baseWhere(organizationId, { brandId: opts.brandId ?? undefined, accountId: opts.accountId ?? undefined }), viewWhere(v)] } })] as const),
    ),
  ]);
  const count = (intents: readonly string[]) => byIntent.filter((b) => b.intent && intents.includes(b.intent)).reduce((s, b) => s + b._count._all, 0);
  const total = byIntent.reduce((s, b) => s + b._count._all, 0);

  const convIds = [...new Set(convs.map((c) => c.conversationId))];
  const sent = await prisma.message.groupBy({
    by: ["conversationId", "senderType"],
    where: { conversationId: { in: convIds }, direction: "OUTBOUND", status: "SENT", NOT: { intent: "private_reply" } },
    _count: { _all: true },
  });
  const answered = new Set(sent.map((s) => s.conversationId));
  const aiAnswered = new Set(sent.filter((s) => s.senderType === "AI").map((s) => s.conversationId));

  // Posts with the most comments
  const byPost = new Map<string, { key: string; subject: string; comments: number; buyers: number; complaints: number; answered: number }>();
  for (const c of convs) {
    const key = c.conversation.externalPostId ?? "unknown";
    const e = byPost.get(key) ?? { key, subject: c.conversation.subject ?? "Comment on a post", comments: 0, buyers: 0, complaints: 0, answered: 0 };
    e.comments++;
    if (c.intent && (BUYER_INTENTS as readonly string[]).includes(c.intent)) e.buyers++;
    if (c.intent && (COMPLAINT_INTENTS as readonly string[]).includes(c.intent)) e.complaints++;
    if (answered.has(c.conversationId)) e.answered++;
    byPost.set(key, e);
  }
  const titles = await postTitles(organizationId, [...byPost.keys()]);
  const topPosts = [...byPost.values()]
    .sort((a, b) => b.comments - a.comments)
    .slice(0, 6)
    .map((p) => ({ title: titles.get(p.key)?.title ?? p.subject.replace(/^Comment on "?|"$/g, ""), postId: titles.get(p.key)?.postId ?? null, comments: p.comments, buyers: p.buyers, complaints: p.complaints, answered: p.answered }));

  const answerable = convIds.length - convs.filter((c) => c.intent === "spam").length;
  return {
    days: opts.days ?? 30,
    total,
    buyers: count(BUYER_INTENTS),
    questions: count(QUESTION_INTENTS),
    complaints: count(COMPLAINT_INTENTS),
    spam: count(["spam"]),
    hidden,
    hiddenByAi,
    privateReplies,
    answeredRate: answerable > 0 ? Math.round((convs.filter((c) => c.intent !== "spam" && answered.has(c.conversationId)).length / answerable) * 100) : null,
    aiAnsweredRate: answerable > 0 ? Math.round((convs.filter((c) => c.intent !== "spam" && aiAnswered.has(c.conversationId)).length / answerable) * 100) : null,
    views: Object.fromEntries(viewCounts) as Record<"needs_reply" | "spam", number>,
    topPosts,
  };
}

async function loadComment(organizationId: string, messageId: string) {
  const msg = await prisma.message.findFirst({
    where: { id: messageId, organizationId, direction: "INBOUND", conversation: { channel: { in: [...COMMENT_CHANNELS] } } },
    include: { conversation: { include: { customer: true } } },
  });
  if (!msg) throw errors.notFound("Comment not found");
  return msg;
}

function sendErrorToApi(err: unknown): never {
  if (err instanceof SendError) {
    if (err.status === 404) throw errors.notFound(err.message);
    if (err.status === 400) throw errors.badRequest(err.message);
    throw errors.conflict(err.message);
  }
  throw err;
}

export async function setCommentHidden(organizationId: string, userId: string, messageId: string, hidden: boolean) {
  const msg = await loadComment(organizationId, messageId);
  let res: Awaited<ReturnType<ReturnType<typeof inboxEngine>["moderateComment"]>>;
  try {
    res = await inboxEngine().moderateComment(msg.id, hidden, userId);
  } catch (err) {
    sendErrorToApi(err);
  }
  if (!res.ok) throw errors.conflict(res.error ?? "Meta did not apply the change");
  return { id: msg.id, isHidden: hidden, simulated: res.simulated ?? false };
}

export async function sendPrivateReply(organizationId: string, userId: string, messageId: string, text: string) {
  const msg = await loadComment(organizationId, messageId);
  let res: Awaited<ReturnType<ReturnType<typeof inboxEngine>["sendPrivateReply"]>>;
  try {
    res = await inboxEngine().sendPrivateReply(msg.id, text, userId);
  } catch (err) {
    sendErrorToApi(err);
  }
  if (!res.ok) throw errors.conflict(res.error ?? "The private reply was not sent");
  return { id: msg.id, replyId: res.replyId ?? null, simulated: res.simulated ?? false };
}

/** A grounded draft for a private reply (written as a DM, from brand knowledge only). Nothing is sent. */
export async function suggestPrivateReply(organizationId: string, messageId: string) {
  const msg = await loadComment(organizationId, messageId);
  const c = msg.conversation;
  const knowledge = await loadBrandKnowledge(prisma, organizationId, c.brandId);
  if (!knowledge) throw errors.notFound("Brand not found");
  const setting = await prisma.aiAgentSetting.findUnique({ where: { brandId_agentType: { brandId: c.brandId, agentType: "COMMENT" } } });
  const classification = classifyMessage(msg.content, knowledge.products);
  const { draft, simulated, notice } = await inboxEngine().draftReply({
    text: msg.content,
    classification,
    knowledge,
    history: [],
    channel: c.channel === "INSTAGRAM_COMMENT" ? "INSTAGRAM_DM" : "MESSENGER",
    customerName: c.customer.name,
    instructions: setting?.instructions ?? null,
    model: setting?.model,
    temperature: setting?.temperature,
    forceMock: setting?.provider === "MOCK",
  });
  const greeting = c.customer.name ? `Hi ${c.customer.name.split(" ")[0]}, thanks for your comment! ` : "Hi, thanks for your comment! ";
  const reply = draft.reply.trim();
  return {
    reply: reply ? (/^(hi|hello|salam|assalam|ہیلو|السلام)/i.test(reply) ? reply : greeting + reply) : "",
    intent: classification.intent,
    simulated,
    notice: notice ?? null,
  };
}
