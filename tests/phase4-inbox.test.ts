/**
 * Phase 4: unified inbox and AI support agent, against the dev database.
 * Runs in the seeded "Rival Tenant" organization on a temporary brand with
 * simulated accounts; everything is deleted afterwards.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@aimh/database";
import { InboxEngine } from "@aimh/inbox";
import { metaConfigFromEnv, MockMessenger, type InboundEvent, type SendReplyRequest } from "@aimh/meta";
import { ApiError } from "@/lib/errors";
import { listAgentSettings, updateAgentSetting } from "@/lib/services/agents";
import { createBrand, createProduct } from "@/lib/services/brands";
import {
  approveReply,
  getConversation,
  listConversations,
  rejectReply,
  sendHumanReply,
  simulateIncoming,
  suggestReply,
  updateConversation,
  updateCustomer,
} from "@/lib/services/inbox";
import { connectMock } from "@/lib/services/social-accounts";

const hasDb = Boolean(process.env.DATABASE_URL);

async function apiError(p: Promise<unknown>): Promise<ApiError> {
  const err = await p.then(
    () => null,
    (e) => e,
  );
  expect(err).toBeInstanceOf(ApiError);
  return err as ApiError;
}

class RecordingMessenger extends MockMessenger {
  calls: SendReplyRequest[] = [];
  override async send(req: SendReplyRequest) {
    this.calls.push(req);
    return super.send(req);
  }
}

describe.skipIf(!hasDb)("phase 4 unified inbox & support agent", () => {
  let rivalOrg: string;
  let demoOrg: string;
  let userId: string;
  let brandId: string;
  let igAccount: { id: string; externalId: string };
  let fbAccount: { id: string; externalId: string };
  const messenger = new RecordingMessenger();
  const engine = new InboxEngine({ metaConfig: { ...metaConfigFromEnv(), mode: "mock" }, aiConfig: { provider: "mock", baseUrl: "", model: "x", timeoutMs: 1000 }, mockMessenger: messenger });
  let seq = 0;

  const dm = (text: string, sender = "cust_1", over: Partial<InboundEvent> = {}): InboundEvent => ({
    platform: "INSTAGRAM",
    channel: "INSTAGRAM_DM",
    accountExternalId: igAccount.externalId,
    senderId: sender,
    senderName: "Ayesha Khan",
    senderUsername: "ayesha.k",
    threadId: sender,
    externalMessageId: `p4_mid_${Date.now()}_${seq++}`,
    text,
    timestamp: new Date(),
    postId: null,
    ...over,
  });

  async function setSupport(data: { autoExecute?: boolean; isEnabled?: boolean; confidenceThreshold?: number }) {
    await prisma.aiAgentSetting.update({ where: { brandId_agentType: { brandId, agentType: "SUPPORT" } }, data });
  }

  async function receive(text: string, sender?: string, over?: Partial<InboundEvent>) {
    const ingest = await engine.ingest(dm(text, sender, over));
    expect(ingest.status).toBe("created");
    const agent = await engine.runAgent(ingest.messageId!);
    return { ingest, agent };
  }

  beforeAll(async () => {
    rivalOrg = (await prisma.organization.findUniqueOrThrow({ where: { slug: "rival-tenant" } })).id;
    demoOrg = (await prisma.organization.findUniqueOrThrow({ where: { slug: "demo-agency" } })).id;
    userId = (await prisma.user.findFirstOrThrow({ where: { organizationId: rivalOrg, role: { in: ["OWNER", "ADMIN"] } } })).id;
    const brand = await createBrand(rivalOrg, {
      name: `P4 Test ${Date.now()}`,
      primaryColor: "#123456",
      defaultLanguage: "en",
      shippingPolicy: "Delivery in 3-5 working days across Pakistan.",
    } as never);
    brandId = brand.id;
    await createProduct(rivalOrg, brandId, { name: "Clay Mug", sku: "MUG-1", price: 1299, currency: "PKR", stockQuantity: 20, lowStockThreshold: 5, productUrl: "https://shop.example.com/mug" } as never, "PKR");
    const conn = await connectMock(rivalOrg, brandId);
    const ig = conn.connected.find((a) => a.platform === "INSTAGRAM")!;
    const fb = conn.connected.find((a) => a.platform === "FACEBOOK")!;
    igAccount = { id: ig.id, externalId: (await prisma.socialAccount.findUniqueOrThrow({ where: { id: ig.id } })).externalId };
    fbAccount = { id: fb.id, externalId: (await prisma.socialAccount.findUniqueOrThrow({ where: { id: fb.id } })).externalId };
    await setSupport({ autoExecute: true, confidenceThreshold: 0.85 });
  });

  afterAll(async () => {
    if (!brandId) return;
    const convs = await prisma.conversation.findMany({ where: { brandId }, select: { id: true } });
    const msgs = await prisma.message.findMany({ where: { conversationId: { in: convs.map((c) => c.id) } }, select: { id: true } });
    await prisma.approval.deleteMany({ where: { organizationId: rivalOrg, entityType: "message", entityId: { in: msgs.map((m) => m.id) } } });
    await prisma.approval.deleteMany({ where: { brandId } });
    await prisma.brand.delete({ where: { id: brandId } }).catch(() => {});
  });

  it("stores webhook events once and ignores unknown accounts", async () => {
    const event = dm("Hello there");
    const first = await engine.ingest(event);
    expect(first.status).toBe("created");
    expect((await engine.ingest(event)).status).toBe("duplicate");
    expect((await engine.ingest({ ...event, accountExternalId: "nobody", externalMessageId: "other" })).status).toBe("unknown_account");
    expect(await prisma.message.count({ where: { externalMessageId: event.externalMessageId } })).toBe(1);

    // Handled exactly once even when two workers race for it.
    const results = await Promise.all([engine.runAgent(first.messageId!), engine.runAgent(first.messageId!)]);
    expect(results.filter((r) => r.status === "handled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "already_processed")).toHaveLength(1);
  });

  it("auto-answers routine questions from live brand data", async () => {
    messenger.calls = [];
    const { ingest, agent } = await receive("How much is the clay mug? Do you deliver to Karachi?", "cust_price");
    expect(agent).toMatchObject({ status: "handled", action: "auto_send", sent: true, simulatedAi: true });
    const reply = await prisma.message.findUniqueOrThrow({ where: { id: agent.replyId! } });
    expect(reply).toMatchObject({ status: "SENT", senderType: "AI", aiSimulated: true });
    expect(reply.content).toContain("PKR 1,299");
    expect(reply.content).toContain("3-5 working days");
    expect(messenger.calls.at(-1)).toMatchObject({ channel: "INSTAGRAM_DM", recipientId: "cust_price", humanAgentTag: false });
    const convo = await prisma.conversation.findUniqueOrThrow({ where: { id: ingest.conversationId! } });
    expect(convo).toMatchObject({ status: "RESOLVED", lastIntent: "price_inquiry", unreadCount: 0 });
    const log = await prisma.automationLog.findFirst({ where: { organizationId: rivalOrg, event: "support.auto_send" }, orderBy: { createdAt: "desc" } });
    expect(log?.payload).toMatchObject({ conversationId: convo.id });
  });

  it("escalates complaints to a human and stays quiet in Human mode", async () => {
    const { ingest, agent } = await receive("My mug arrived broken, very disappointed!", "cust_complaint");
    expect(agent.action).toBe("escalate");
    const convo = await prisma.conversation.findUniqueOrThrow({ where: { id: ingest.conversationId! } });
    expect(convo).toMatchObject({ mode: "HUMAN", status: "ESCALATED", priority: 2, escalationReason: "Complaint detected" });
    const draft = await prisma.message.findUniqueOrThrow({ where: { id: agent.replyId! } });
    expect(draft.status).toBe("DRAFT"); // a suggestion only, never sent

    const sentBefore = messenger.calls.length;
    const next = await receive("Hello?? Anyone?", "cust_complaint");
    expect(next.agent.action).toBe("none");
    expect(messenger.calls.length).toBe(sentBefore);
  });

  it("asks for approval when auto-reply is off; approve with edits sends once", async () => {
    await setSupport({ autoExecute: false });
    const { ingest, agent } = await receive("Is the clay mug in stock?", "cust_approve");
    expect(agent.action).toBe("needs_approval");
    const approval = await prisma.approval.findFirstOrThrow({ where: { entityType: "message", entityId: agent.replyId! } });
    expect(approval).toMatchObject({ type: "AI_REPLY", status: "PENDING", requestedByAgent: "Support Agent" });
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id: ingest.conversationId! } })).status).toBe("PENDING");

    const result = await approveReply(rivalOrg, userId, agent.replyId!, "Yes! The Clay Mug is in stock.");
    expect(result).toMatchObject({ ok: true, status: "SENT" });
    const sent = await prisma.message.findUniqueOrThrow({ where: { id: agent.replyId! } });
    expect(sent).toMatchObject({ status: "SENT", content: "Yes! The Clay Mug is in stock.", sentById: userId });
    expect(sent.aiFlags).toContain("Edited by a team member before sending");
    expect((await prisma.approval.findUniqueOrThrow({ where: { id: approval.id } })).status).toBe("EXECUTED");
    expect((await apiError(approveReply(rivalOrg, userId, agent.replyId!))).status).toBe(409);
    await setSupport({ autoExecute: true });
  });

  it("rejects drafts and retires stale drafts when the customer writes again", async () => {
    await setSupport({ autoExecute: false });
    const a = await receive("Is the clay mug in stock?", "cust_reject");
    await rejectReply(rivalOrg, userId, a.agent.replyId!, "Not now");
    expect((await prisma.message.findUniqueOrThrow({ where: { id: a.agent.replyId! } })).status).toBe("DISCARDED");
    expect((await prisma.approval.findFirstOrThrow({ where: { entityId: a.agent.replyId! } })).status).toBe("REJECTED");

    const b = await receive("How much is the clay mug?", "cust_reject");
    const c = await receive("Also, do you deliver to Quetta?", "cust_reject");
    expect((await prisma.message.findUniqueOrThrow({ where: { id: b.agent.replyId! } })).status).toBe("DISCARDED");
    expect((await prisma.approval.findFirstOrThrow({ where: { entityId: b.agent.replyId! } })).status).toBe("EXPIRED");
    expect((await prisma.message.findUniqueOrThrow({ where: { id: c.agent.replyId! } })).status).toBe("PENDING_APPROVAL");
    await setSupport({ autoExecute: true });
  });

  it("ignores spam and never auto-sends to customers who opted out", async () => {
    const spam = await receive("Earn $500/day from home, DM me!!!", "cust_spam");
    expect(spam.agent.action).toBe("ignore");
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id: spam.ingest.conversationId! } })).status).toBe("RESOLVED");

    const first = await receive("Hi", "cust_optout");
    const convo = await prisma.conversation.findUniqueOrThrow({ where: { id: first.ingest.conversationId! }, include: { customer: true } });
    await updateCustomer(rivalOrg, convo.customerId, { consentStatus: "DENIED" });
    const next = await receive("How much is the clay mug?", "cust_optout");
    expect(next.agent.action).toBe("needs_approval");
  });

  it("enforces Meta's messaging windows", async () => {
    await setSupport({ autoExecute: false });
    const { ingest, agent } = await receive("How much is the clay mug?", "cust_window");
    const id = ingest.conversationId!;
    await prisma.conversation.update({ where: { id }, data: { lastInboundAt: new Date(Date.now() - 30 * 3_600_000) } });

    // An untouched AI draft may only go out within 24 hours.
    const late = await approveReply(rivalOrg, userId, agent.replyId!);
    expect(late).toMatchObject({ ok: false, status: "FAILED" });
    expect(late.error).toMatch(/24-hour/);

    // A team member may still answer for 7 days, with the HUMAN_AGENT tag.
    const human = await sendHumanReply(rivalOrg, userId, id, { text: "Sorry for the wait! The mug is PKR 1,299." });
    expect(human).toMatchObject({ ok: true, status: "SENT" });

    await prisma.conversation.update({ where: { id }, data: { lastInboundAt: new Date(Date.now() - 8 * 86_400_000) } });
    expect((await apiError(sendHumanReply(rivalOrg, userId, id, { text: "Hello again" }))).status).toBe(409);
    await setSupport({ autoExecute: true });
  });

  it("uses the HUMAN_AGENT tag after 24h and answers comments publicly", async () => {
    const tagEngine = new InboxEngine({ metaConfig: { ...metaConfigFromEnv(), mode: "mock" }, aiConfig: { provider: "mock", baseUrl: "", model: "x", timeoutMs: 1000 }, mockMessenger: messenger });
    const { ingest } = await receive("Thanks!", "cust_tag");
    await prisma.conversation.update({ where: { id: ingest.conversationId! }, data: { lastInboundAt: new Date(Date.now() - 30 * 3_600_000) } });
    const msg = await prisma.message.create({ data: { organizationId: rivalOrg, conversationId: ingest.conversationId!, direction: "OUTBOUND", senderType: "HUMAN", content: "You're welcome!", status: "DRAFT", sentById: userId } });
    messenger.calls = [];
    expect((await tagEngine.send(msg.id, { sender: "HUMAN" })).ok).toBe(true);
    expect(messenger.calls[0]).toMatchObject({ humanAgentTag: true });

    // Comments follow the Comment agent's own settings (phase 6).
    await prisma.aiAgentSetting.update({ where: { brandId_agentType: { brandId, agentType: "COMMENT" } }, data: { autoExecute: true, confidenceThreshold: 0.85 } });
    const comment = await engine.ingest(
      dm("How much is the clay mug?", "commenter_1", { platform: "FACEBOOK", channel: "FACEBOOK_COMMENT", accountExternalId: fbAccount.externalId, threadId: "fb_comment_1", postId: "fb_post_1", senderUsername: null }),
    );
    const res = await engine.runAgent(comment.messageId!);
    expect(res.action).toBe("auto_send");
    expect(messenger.calls.at(-1)).toMatchObject({ channel: "FACEBOOK_COMMENT", commentId: "fb_comment_1" });
  });

  it("supports mode switching, suggestions, the simulator and listing", async () => {
    const sim = await simulateIncoming(rivalOrg, { socialAccountId: igAccount.id, channel: "INSTAGRAM_DM", customerName: "Bilal Ahmed", text: "Clay mug kitne ka hai?" });
    expect(sim.agent.action).toBe("auto_send");
    let detail = await getConversation(rivalOrg, sim.conversationId);
    expect(detail.customer).toMatchObject({ name: "Bilal Ahmed", isMock: true });
    expect(detail.messages.map((m) => m.senderType)).toEqual(["CUSTOMER", "AI"]);
    expect(detail.messages[1]!.content).toMatch(/qeemat PKR 1,299/);
    expect(detail.window.ai.open).toBe(true);

    detail = await updateConversation(rivalOrg, sim.conversationId, { mode: "HUMAN", assignedToId: userId });
    expect(detail).toMatchObject({ mode: "HUMAN", assignedTo: { id: userId } });
    detail = await updateConversation(rivalOrg, sim.conversationId, { status: "ESCALATED" });
    expect(detail).toMatchObject({ status: "ESCALATED", mode: "HUMAN" });
    detail = await updateConversation(rivalOrg, sim.conversationId, { mode: "AI" });
    expect(detail).toMatchObject({ status: "OPEN", mode: "AI", escalationReason: null });

    const suggestion = await suggestReply(rivalOrg, sim.conversationId);
    expect(suggestion.reply).toContain("PKR 1,299");
    expect(suggestion.simulated).toBe(true);

    await expect(simulateIncoming(rivalOrg, { socialAccountId: igAccount.id, channel: "MESSENGER", customerName: "X", text: "hi" })).rejects.toThrow(/Instagram account/);

    const list = await listConversations(rivalOrg, userId, { view: "all", brandId, limit: 100 });
    expect(list.conversations.length).toBeGreaterThanOrEqual(8);
    const escalated = await listConversations(rivalOrg, userId, { view: "escalated", brandId, limit: 100 });
    expect(escalated.conversations.every((c) => c.status === "ESCALATED")).toBe(true);
    const search = await listConversations(rivalOrg, userId, { view: "all", brandId, q: "bilal", limit: 10 });
    expect(search.conversations.map((c) => c.id)).toEqual([sim.conversationId]);
  });

  it("keeps tenants apart", async () => {
    const convo = await prisma.conversation.findFirstOrThrow({ where: { brandId } });
    const reply = await prisma.message.findFirst({ where: { conversationId: convo.id, direction: "OUTBOUND" } });
    expect((await apiError(getConversation(demoOrg, convo.id))).status).toBe(404);
    expect((await apiError(updateConversation(demoOrg, convo.id, { mode: "HUMAN" }))).status).toBe(404);
    expect((await apiError(sendHumanReply(demoOrg, userId, convo.id, { text: "x" }))).status).toBe(404);
    if (reply) expect((await apiError(approveReply(demoOrg, userId, reply.id))).status).toBe(404);
    expect((await apiError(simulateIncoming(demoOrg, { socialAccountId: igAccount.id, channel: "INSTAGRAM_DM", customerName: "X", text: "hi" }))).status).toBe(404);
    const demoUser = await prisma.user.findFirstOrThrow({ where: { organizationId: demoOrg } });
    expect((await apiError(updateConversation(rivalOrg, convo.id, { assignedToId: demoUser.id }))).status).toBe(400);
    const demoList = await listConversations(demoOrg, demoUser.id, { view: "all", brandId, limit: 10 });
    expect(demoList.conversations).toHaveLength(0);
  });

  it("manages per-brand agent settings safely", async () => {
    const groups = await listAgentSettings(rivalOrg, brandId);
    expect(groups[0]!.agents.map((a) => a.agentType)).toEqual(["CONTENT", "SUPPORT", "SALES", "LEAD", "COMMENT", "ADS", "ANALYTICS"]);
    const ads = groups[0]!.agents.find((a) => a.agentType === "ADS")!;
    expect((await apiError(updateAgentSetting(rivalOrg, ads.id, { autoExecute: true }))).status).toBe(400);
    expect((await apiError(updateAgentSetting(rivalOrg, ads.id, { requireApproval: false }))).status).toBe(400);
    const support = groups[0]!.agents.find((a) => a.agentType === "SUPPORT")!;
    const updated = await updateAgentSetting(rivalOrg, support.id, { confidenceThreshold: 0.9, instructions: "Always greet warmly." });
    expect(updated).toMatchObject({ confidenceThreshold: 0.9, instructions: "Always greet warmly." });
    expect((await apiError(updateAgentSetting(demoOrg, support.id, { isEnabled: false }))).status).toBe(404);

    // A disabled agent only labels messages.
    await setSupport({ isEnabled: false });
    const off = await receive("How much is the clay mug?", "cust_disabled");
    expect(off.agent.action).toBe("none");
    expect((await prisma.message.findUniqueOrThrow({ where: { id: off.ingest.messageId! } })).intent).toBe("price_inquiry");
    await setSupport({ isEnabled: true });
  });

  it("the worker finishes messages the webhook did not", async () => {
    const ingest = await engine.ingest(dm("How much is the clay mug?", "cust_worker"));
    const summary = await engine.processPending({ organizationId: rivalOrg });
    expect(summary.processed).toBeGreaterThanOrEqual(1);
    expect((await prisma.message.findUniqueOrThrow({ where: { id: ingest.messageId! } })).processedAt).not.toBeNull();
    expect((await engine.processPending({ organizationId: rivalOrg })).processed).toBe(0);
  });
});
