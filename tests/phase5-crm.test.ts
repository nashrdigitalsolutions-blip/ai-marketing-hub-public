/**
 * Phase 5: CRM, lead qualification and sales pipeline, against the dev database.
 * Runs in the seeded "Rival Tenant" organization on a temporary brand with
 * simulated accounts; everything is deleted afterwards.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@aimh/database";
import { InboxEngine } from "@aimh/inbox";
import { metaConfigFromEnv, MockMessenger, type InboundEvent } from "@aimh/meta";
import { createLeadSchema, createOpportunitySchema, leadListQuerySchema } from "@aimh/shared";
import { ApiError } from "@/lib/errors";
import { createBrand, createProduct } from "@/lib/services/brands";
import { createLead, createOpportunity, exportLeadsCsv, getLead, getPipeline, listLeads, updateLead, updateOpportunity, type Actor } from "@/lib/services/crm";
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

describe.skipIf(!hasDb)("phase 5 CRM & sales pipeline", () => {
  let rivalOrg: string;
  let owner: Actor;
  let viewer: Actor;
  let demoOwner: Actor;
  let brandId: string;
  let productId: string;
  let ig: { externalId: string };
  const started = new Date();
  const engine = new InboxEngine({ metaConfig: { ...metaConfigFromEnv(), mode: "mock" }, aiConfig: { provider: "mock", baseUrl: "", model: "x", timeoutMs: 1000 }, mockMessenger: new MockMessenger() });
  let seq = 0;

  const dm = (text: string, sender: string): InboundEvent => ({
    platform: "INSTAGRAM",
    channel: "INSTAGRAM_DM",
    accountExternalId: ig.externalId,
    senderId: sender,
    senderName: "Bilal Ahmed",
    senderUsername: "bilal.a",
    threadId: sender,
    externalMessageId: `p5_mid_${Date.now()}_${seq++}`,
    text,
    timestamp: new Date(),
    postId: null,
  });

  async function receive(text: string, sender: string) {
    const ingest = await engine.ingest(dm(text, sender));
    expect(ingest.status).toBe("created");
    return engine.runAgent(ingest.messageId!);
  }

  beforeAll(async () => {
    rivalOrg = (await prisma.organization.findUniqueOrThrow({ where: { slug: "rival-tenant" } })).id;
    const demoOrg = (await prisma.organization.findUniqueOrThrow({ where: { slug: "demo-agency" } })).id;
    const ownerUser = await prisma.user.findFirstOrThrow({ where: { organizationId: rivalOrg, role: "OWNER" } });
    owner = { id: ownerUser.id, role: "OWNER", organizationId: rivalOrg };
    viewer = { id: ownerUser.id, role: "VIEWER", organizationId: rivalOrg };
    const demoUser = await prisma.user.findFirstOrThrow({ where: { organizationId: demoOrg, role: "OWNER" } });
    demoOwner = { id: demoUser.id, role: "OWNER", organizationId: demoOrg };

    const brand = await createBrand(rivalOrg, { name: `P5 Test ${Date.now()}`, primaryColor: "#123456", defaultLanguage: "en" } as never);
    brandId = brand.id;
    const product = await createProduct(rivalOrg, brandId, { name: "Clay Mug", sku: "MUG-5", price: 1500, currency: "PKR", stockQuantity: 20, lowStockThreshold: 5, productUrl: "https://shop.example.com/mug" } as never, "PKR");
    productId = (product as { id: string }).id;
    const conn = await connectMock(rivalOrg, brandId);
    const igId = conn.connected.find((a) => a.platform === "INSTAGRAM")!.id;
    ig = { externalId: (await prisma.socialAccount.findUniqueOrThrow({ where: { id: igId } })).externalId };
    // Turn the support agent off so these tests are only about the lead agent.
    await prisma.aiAgentSetting.updateMany({ where: { brandId, agentType: "SUPPORT" }, data: { isEnabled: false } });
    await prisma.aiAgentSetting.updateMany({ where: { brandId, agentType: "LEAD" }, data: { isEnabled: true, autoExecute: true } });
  });

  afterAll(async () => {
    if (!brandId) return;
    const leads = await prisma.lead.findMany({ where: { brandId }, select: { id: true } });
    await prisma.notification.deleteMany({ where: { organizationId: rivalOrg, createdAt: { gte: started } } });
    await prisma.approval.deleteMany({ where: { organizationId: rivalOrg, createdAt: { gte: started } } });
    await prisma.lead.deleteMany({ where: { id: { in: leads.map((l) => l.id) } } });
    await prisma.brand.delete({ where: { id: brandId } }).catch(() => {});
  });

  it("captures a lead from a buying message and never overwrites known contact details", async () => {
    const first = await receive("Hi, I want to buy 2 clay mugs. What's the price?", "p5_buyer");
    expect(first.lead).toMatchObject({ created: true });
    const leadId = first.lead!.leadId;
    const lead = await prisma.lead.findUniqueOrThrow({ where: { id: leadId } });
    expect(lead).toMatchObject({ brandId, status: "NEW", source: "INSTAGRAM_DM", productInterest: "Clay Mug" });
    expect(lead.conversationId).toBeTruthy();
    expect(await prisma.leadActivity.count({ where: { leadId, type: "CREATED" } })).toBe(1);

    // A person entered the phone number; the AI must not replace it.
    await prisma.lead.update({ where: { id: leadId }, data: { phone: "+923001112223" } });
    const second = await receive("I need them today please, my number is 03009998887", "p5_buyer");
    expect(second.lead).toMatchObject({ leadId, created: false });
    const after = await prisma.lead.findUniqueOrThrow({ where: { id: leadId } });
    expect(after.phone).toBe("+923001112223");
    expect(after.score).toBeGreaterThan(lead.score);

    // Scores are explainable: the breakdown adds up to the score.
    const breakdown = after.scoreBreakdown as { points: number }[];
    expect(Math.max(0, Math.min(100, breakdown.reduce((s, b) => s + b.points, 0)))).toBe(after.score);
  });

  it("only buying intents start a lead", async () => {
    const r = await receive("Thanks, have a nice day!", "p5_chatter");
    expect(r.lead ?? null).toBeNull();
    expect(await prisma.lead.count({ where: { brandId, customer: { externalId: "p5_chatter" } } })).toBe(0);
  });

  it("a hot lead gets a follow-up task and a notification, and auto-qualifies", async () => {
    await receive("I want to buy 5 clay mugs right now, how do I order?", "p5_hot");
    const r = await receive("Please send the checkout link today, I'm ready to pay. My number is 03001234567", "p5_hot");
    const lead = await prisma.lead.findUniqueOrThrow({ where: { id: r.lead!.leadId } });
    expect(lead.category).toBe("HOT");
    expect(lead.status).toBe("QUALIFIED");
    const tasks = await prisma.task.findMany({ where: { leadId: lead.id, status: "OPEN" } });
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.source).toBe("AI");
    expect(await prisma.notification.count({ where: { organizationId: rivalOrg, entityId: lead.id } })).toBeGreaterThan(0);
  });

  it("a brand reply moves a new lead to contacted", async () => {
    const lead = await prisma.lead.findFirstOrThrow({ where: { brandId, customer: { externalId: "p5_buyer" } } });
    await prisma.lead.update({ where: { id: lead.id }, data: { status: "NEW" } });
    await engine.crm.noteOutboundReply(lead.conversationId!, "HUMAN");
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe("CONTACTED");
  });

  it("turns due follow-ups into tasks once", async () => {
    const lead = await createLead(owner, createLeadSchema.parse({ brandId, name: "Due Lead", productInterest: "Clay Mug" }));
    await prisma.lead.update({ where: { id: lead.id }, data: { nextFollowUpAt: new Date(Date.now() - 60_000) } });
    await prisma.task.deleteMany({ where: { leadId: lead.id } });
    const res = await engine.crm.processFollowUps({ organizationId: rivalOrg, limit: 500 });
    expect(res.tasksCreated).toBeGreaterThanOrEqual(1);
    expect(await prisma.task.count({ where: { leadId: lead.id, status: "OPEN", source: "AUTOMATION" } })).toBe(1);
    await engine.crm.processFollowUps({ organizationId: rivalOrg, limit: 500 });
    expect(await prisma.task.count({ where: { leadId: lead.id, status: "OPEN" } })).toBe(1);
  });

  it("requires a reason to mark a lead lost and closes its tasks", async () => {
    const lead = await createLead(owner, createLeadSchema.parse({ brandId, name: "Lost Lead" }));
    expect((await apiError(updateLead(owner, lead.id, { status: "LOST" } as never))).status).toBe(400);
    await prisma.task.create({ data: { organizationId: rivalOrg, brandId, leadId: lead.id, title: "Call", dueAt: new Date(), source: "MANUAL" } });
    const lost = await updateLead(owner, lead.id, { status: "LOST", lostReason: "Bought elsewhere" } as never);
    expect(lost).toMatchObject({ status: "LOST", score: 0, lostReason: "Bought elsewhere" });
    expect(await prisma.task.count({ where: { leadId: lead.id, status: "OPEN" } })).toBe(0);
  });

  it("keeps deals and lead status in sync", async () => {
    const lead = await createLead(owner, createLeadSchema.parse({ brandId, name: "Deal Lead" }));
    const deal = await createOpportunity(owner, createOpportunitySchema.parse({ leadId: lead.id, productId, quantity: 3 }));
    expect(deal).toMatchObject({ value: 4500, stage: "DISCOVERY", probability: 10 });
    expect((await getLead(owner, lead.id)).status).toBe("PROPOSAL");

    await updateOpportunity(owner, deal.id, { stage: "NEGOTIATION" } as never);
    const pipe = await getPipeline(owner, { brandId } as never);
    expect(pipe.summary.weightedValue).toBeGreaterThanOrEqual(4500 * 0.65);

    await updateOpportunity(owner, deal.id, { stage: "WON" } as never);
    const won = await getLead(owner, lead.id);
    expect(won).toMatchObject({ status: "WON", score: 100 });
  });

  it("hides contact details from viewers and keeps tenants apart", async () => {
    const lead = await createLead(owner, createLeadSchema.parse({ brandId, name: "Private Lead", email: "private.person@example.com", phone: "+923331234567" }));
    const asViewer = await getLead(viewer, lead.id);
    expect(asViewer.contactsHidden).toBe(true);
    expect(asViewer.email).toBe("p***@example.com");
    expect(asViewer.phone).not.toContain("1234");
    expect((await getLead(owner, lead.id)).email).toBe("private.person@example.com");

    // Another organization cannot see or change it.
    expect((await apiError(getLead(demoOwner, lead.id))).status).toBe(404);
    expect((await apiError(updateLead(demoOwner, lead.id, { name: "x" } as never))).status).toBe(404);
    const demoList = await listLeads(demoOwner, leadListQuerySchema.parse({ q: "Private Lead", scope: "all" }));
    expect(demoList.leads.find((l: { id: string }) => l.id === lead.id)).toBeUndefined();
    const csv = await exportLeadsCsv(demoOwner, leadListQuerySchema.parse({ q: "Private Lead", scope: "all" }));
    expect(csv.csv).not.toContain("private.person@example.com");
  });

  it("exports CSV safely", async () => {
    await createLead(owner, createLeadSchema.parse({ brandId, name: "=HYPERLINK(\"evil\")" }));
    const out = await exportLeadsCsv(owner, leadListQuerySchema.parse({ brandId, scope: "all" }));
    const text = out.csv;
    expect(text).toContain("'=HYPERLINK");
    expect(text).not.toMatch(/(^|,)=HYPERLINK/m);
  });
});
