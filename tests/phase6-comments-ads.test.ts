/**
 * Phase 6: comment automation and ads analytics, against the dev database.
 * Runs in the seeded "Rival Tenant" organization on a temporary brand with a
 * simulated ad account; everything it creates is deleted afterwards.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma, Prisma } from "@aimh/database";
import { AdsEngine, MAX_STEP_INCREASE_PCT } from "@aimh/analytics";
import { InboxEngine } from "@aimh/inbox";
import { metaConfigFromEnv, MockAdsApi, MockMessenger, type InboundEvent } from "@aimh/meta";
import { ApiError } from "@/lib/errors";
import { createBrand } from "@/lib/services/brands";
import { listComments, sendPrivateReply, setCommentHidden } from "@/lib/services/comments";
import {
  actOnRecommendation,
  connectMockAdAccount,
  createDraft,
  decideAdApproval,
  getAdsOverview,
  getCampaignDetail,
  updateCampaign,
  type Actor,
} from "@/lib/services/ads";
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

describe.skipIf(!hasDb)("phase 6 comment automation", () => {
  let rivalOrg: string;
  let userId: string;
  let brandId: string;
  let fb: { externalId: string };
  const started = new Date();
  const messenger = new MockMessenger();
  const engine = new InboxEngine({ metaConfig: { ...metaConfigFromEnv(), mode: "mock" }, aiConfig: { provider: "mock", baseUrl: "", model: "x", timeoutMs: 1000 }, mockMessenger: messenger });
  let seq = 0;

  const comment = (text: string, sender: string): InboundEvent => ({
    platform: "FACEBOOK",
    channel: "FACEBOOK_COMMENT",
    accountExternalId: fb.externalId,
    senderId: sender,
    senderName: "Sana Khan",
    senderUsername: null,
    threadId: `p6_comment_${Date.now()}_${seq}`,
    externalMessageId: `p6_cmt_${Date.now()}_${seq++}`,
    text,
    timestamp: new Date(),
    postId: "p6_post_1",
  });

  async function receive(text: string, sender = `p6_user_${seq}`) {
    const ingest = await engine.ingest(comment(text, sender));
    expect(ingest.status).toBe("created");
    return { messageId: ingest.messageId!, result: await engine.runAgent(ingest.messageId!) };
  }

  beforeAll(async () => {
    rivalOrg = (await prisma.organization.findUniqueOrThrow({ where: { slug: "rival-tenant" } })).id;
    userId = (await prisma.user.findFirstOrThrow({ where: { organizationId: rivalOrg, role: { in: ["OWNER", "ADMIN"] } } })).id;
    const brand = await createBrand(rivalOrg, { name: `P6 Comments ${Date.now()}`, primaryColor: "#123456", defaultLanguage: "en" } as never);
    brandId = brand.id;
    const conn = await connectMock(rivalOrg, brandId);
    const fbId = conn.connected.find((a) => a.platform === "FACEBOOK")!.id;
    fb = { externalId: (await prisma.socialAccount.findUniqueOrThrow({ where: { id: fbId } })).externalId };
  });

  afterAll(async () => {
    if (!brandId) return;
    await prisma.notification.deleteMany({ where: { organizationId: rivalOrg, createdAt: { gte: started } } });
    await prisma.approval.deleteMany({ where: { organizationId: rivalOrg, createdAt: { gte: started } } });
    await prisma.lead.deleteMany({ where: { brandId } });
    await prisma.brand.delete({ where: { id: brandId } }).catch(() => {});
  });

  it("only flags spam for a person when the Comment agent is not in auto mode", async () => {
    await prisma.aiAgentSetting.update({ where: { brandId_agentType: { brandId, agentType: "COMMENT" } }, data: { isEnabled: true, autoExecute: false } });
    const { messageId, result } = await receive("Earn $500/day from home, DM me for collab!!! bit.ly/xyz");
    expect(result.moderation).toBe("flagged");
    const msg = await prisma.message.findUniqueOrThrow({ where: { id: messageId } });
    expect(msg).toMatchObject({ intent: "spam", isHidden: false });
    const list = await listComments(rivalOrg, { view: "spam", page: 1, limit: 20, brandId } as never);
    expect(list.comments.map((c) => c.id)).toContain(messageId);
  });

  it("hides spam through the moderation API in auto mode, and a person can unhide it", async () => {
    await prisma.aiAgentSetting.update({ where: { brandId_agentType: { brandId, agentType: "COMMENT" } }, data: { autoExecute: true } });
    const { messageId, result } = await receive("you won a prize!! claim your reward at tinyurl.com/abc");
    expect(result.moderation).toBe("hidden");
    expect(await prisma.message.findUniqueOrThrow({ where: { id: messageId } })).toMatchObject({ isHidden: true, hiddenBy: "AI" });
    // No public reply to spam.
    expect(await prisma.message.count({ where: { conversation: { messages: { some: { id: messageId } } }, direction: "OUTBOUND" } })).toBe(0);

    const r = await setCommentHidden(rivalOrg, userId, messageId, false);
    expect(r).toMatchObject({ isHidden: false, simulated: true });
    expect(await prisma.message.findUniqueOrThrow({ where: { id: messageId } })).toMatchObject({ isHidden: false, hiddenAt: null });
  });

  it("sends at most one private reply per comment, within 7 days, never without consent", async () => {
    const { messageId } = await receive("Is this available in blue?");
    const sent = await sendPrivateReply(rivalOrg, userId, messageId, "Hi Sana, thanks for asking! Let me check with the team.");
    expect(sent.simulated).toBe(true);
    const reply = await prisma.message.findUniqueOrThrow({ where: { id: sent.replyId! } });
    expect(reply).toMatchObject({ direction: "OUTBOUND", senderType: "HUMAN", intent: "private_reply", status: "SENT" });
    expect((await apiError(sendPrivateReply(rivalOrg, userId, messageId, "Second one"))).status).toBe(409);

    const old = await receive("Price please?");
    await prisma.message.update({ where: { id: old.messageId }, data: { createdAt: new Date(Date.now() - 8 * 86_400_000) } });
    expect((await apiError(sendPrivateReply(rivalOrg, userId, old.messageId, "Hello"))).message).toMatch(/7 days/);

    const declined = await receive("Nice!", "p6_no_consent");
    const convo = await prisma.message.findUniqueOrThrow({ where: { id: declined.messageId }, include: { conversation: true } });
    await prisma.customer.update({ where: { id: convo.conversation.customerId }, data: { consentStatus: "WITHDRAWN" } });
    expect((await apiError(sendPrivateReply(rivalOrg, userId, declined.messageId, "Hello"))).message).toMatch(/agreed/);
  });

  it("keeps comments tenant-isolated", async () => {
    const { messageId } = await receive("Lovely work");
    const demoOrg = (await prisma.organization.findUniqueOrThrow({ where: { slug: "demo-agency" } })).id;
    const demoUser = (await prisma.user.findFirstOrThrow({ where: { organizationId: demoOrg } })).id;
    expect((await apiError(setCommentHidden(demoOrg, demoUser, messageId, true))).status).toBe(404);
    expect((await apiError(sendPrivateReply(demoOrg, demoUser, messageId, "hi"))).status).toBe(404);
  });
});

describe.skipIf(!hasDb)("phase 6 ads analytics", () => {
  let rivalOrg: string;
  let owner: Actor;
  let manager: Actor;
  let demoOwner: Actor;
  let brandId: string;
  let adAccountId: string;
  let campaignId: string;
  let previousLimit: Prisma.Decimal;
  const started = new Date();

  beforeAll(async () => {
    rivalOrg = (await prisma.organization.findUniqueOrThrow({ where: { slug: "rival-tenant" } })).id;
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: rivalOrg } });
    previousLimit = org.adSpendDailyLimit;
    await prisma.organization.update({ where: { id: rivalOrg }, data: { adSpendDailyLimit: new Prisma.Decimal(0) } });
    const ownerUser = await prisma.user.findFirstOrThrow({ where: { organizationId: rivalOrg, role: "OWNER" } });
    owner = { userId: ownerUser.id, role: "OWNER", organizationId: rivalOrg };
    manager = { userId: ownerUser.id, role: "MANAGER", organizationId: rivalOrg };
    const demoOrg = (await prisma.organization.findUniqueOrThrow({ where: { slug: "demo-agency" } })).id;
    const demoUser = await prisma.user.findFirstOrThrow({ where: { organizationId: demoOrg, role: "OWNER" } });
    demoOwner = { userId: demoUser.id, role: "OWNER", organizationId: demoOrg };
    const brand = await createBrand(rivalOrg, { name: `P6 Ads ${Date.now()}`, primaryColor: "#654321", defaultLanguage: "en" } as never);
    brandId = brand.id;
  });

  afterAll(async () => {
    if (!rivalOrg) return;
    await prisma.organization.update({ where: { id: rivalOrg }, data: { adSpendDailyLimit: previousLimit } });
    if (!brandId) return;
    await prisma.notification.deleteMany({ where: { organizationId: rivalOrg, createdAt: { gte: started } } });
    await prisma.approval.deleteMany({ where: { organizationId: rivalOrg, createdAt: { gte: started } } });
    await prisma.brand.delete({ where: { id: brandId } }).catch(() => {});
  });

  it("connects a simulated ad account, syncs insights and analyses every campaign", async () => {
    const r = await connectMockAdAccount(rivalOrg, brandId);
    adAccountId = r.accountId;
    const account = await prisma.adAccount.findUniqueOrThrow({ where: { id: adAccountId } });
    expect(account).toMatchObject({ isMock: true, status: "CONNECTED", brandId });
    const campaigns = await prisma.campaign.findMany({ where: { adAccountRefId: adAccountId }, orderBy: { name: "asc" } });
    expect(campaigns).toHaveLength(2);
    for (const c of campaigns) {
      expect(c.healthScore).not.toBeNull();
      expect(await prisma.adMetric.count({ where: { campaignId: c.id } })).toBeGreaterThan(20);
    }
    campaignId = campaigns.find((c) => c.objective === "OUTCOME_LEADS")!.id;

    const overview = await getAdsOverview(rivalOrg, { days: 14, brandId });
    expect(overview.totals.spend).toBeGreaterThan(0);
    expect(overview.trend).toHaveLength(14);
    expect(overview.campaigns.map((c) => c.id)).toContain(campaignId);
    expect(overview.anyMock).toBe(true);
    const detail = await getCampaignDetail(rivalOrg, campaignId);
    expect(detail.analysis?.recommendations.length).toBeGreaterThan(0);
    expect(detail.analysis?.simulated).toBe(true);
  });

  it("applies a budget cut directly but turns an increase into a financial approval", async () => {
    const before = Number((await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } })).dailyBudget);
    const cut = await updateCampaign(manager, campaignId, { dailyBudget: before - 500 });
    expect(cut).toMatchObject({ outcome: "applied", simulated: true });
    expect(Number((await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } })).dailyBudget)).toBe(before - 500);

    const up = await updateCampaign(manager, campaignId, { dailyBudget: before - 100 });
    expect(up.outcome).toBe("approval_requested");
    // Nothing changed yet.
    expect(Number((await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } })).dailyBudget)).toBe(before - 500);
    // One open request per campaign.
    expect((await apiError(updateCampaign(manager, campaignId, { dailyBudget: before }))).status).toBe(409);

    const approvalId = up.outcome === "approval_requested" ? up.approval.id : "";
    expect((await apiError(decideAdApproval(manager, approvalId, "approve"))).status).toBe(403);
    const done = await decideAdApproval(owner, approvalId, "approve");
    expect(done).toMatchObject({ status: "EXECUTED", simulated: true });
    expect(Number((await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } })).dailyBudget)).toBe(before - 100);
    expect((await apiError(decideAdApproval(owner, approvalId, "approve"))).status).toBe(409);
  });

  it("never lets an approval exceed the campaign limit or the workspace limit", async () => {
    const c = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
    const limit = Number(c.budgetLimit);
    expect((await apiError(updateCampaign(manager, campaignId, { dailyBudget: limit + 1 }))).message).toMatch(/limit/i);

    // Request within limits, then the owner lowers the workspace limit before approving: execution must fail.
    const req = await actOnRecommendation(manager, campaignId, { type: "INCREASE_BUDGET", proposedDailyBudget: limit });
    expect(req.outcome).toBe("approval_requested");
    await prisma.organization.update({ where: { id: rivalOrg }, data: { adSpendDailyLimit: new Prisma.Decimal(100) } });
    const approvalId = req.outcome === "approval_requested" ? req.approval.id : "";
    expect((await apiError(decideAdApproval(owner, approvalId, "approve"))).status).toBe(400);
    expect(await prisma.approval.findUniqueOrThrow({ where: { id: approvalId } })).toMatchObject({ status: "FAILED" });
    expect(Number((await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } })).dailyBudget)).toBe(Number(c.dailyBudget));
    await prisma.organization.update({ where: { id: rivalOrg }, data: { adSpendDailyLimit: new Prisma.Decimal(0) } });
  });

  it("pauses directly, needs approval to resume, and only owners/admins change limits", async () => {
    expect(await updateCampaign(manager, campaignId, { status: "PAUSED" })).toMatchObject({ outcome: "applied" });
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } })).status).toBe("PAUSED");
    const resume = await updateCampaign(manager, campaignId, { status: "ACTIVE" });
    expect(resume.outcome).toBe("approval_requested");
    const approvalId = resume.outcome === "approval_requested" ? resume.approval.id : "";
    expect(await decideAdApproval(owner, approvalId, "reject", "Not this week")).toMatchObject({ status: "REJECTED" });
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } })).status).toBe("PAUSED");

    expect((await apiError(updateCampaign(manager, campaignId, { budgetLimit: 999_999 }))).status).toBe(403);
    expect(await updateCampaign(owner, campaignId, { budgetLimit: 9000 })).toMatchObject({ outcome: "applied" });
  });

  it("launches a draft only after approval; the simulator marks it simulated", async () => {
    const draft = await createDraft(manager, { brandId, adAccountId, name: "P6 Draft", objective: "OUTCOME_LEADS", dailyBudget: 1000, budgetLimit: 2000 });
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe("DRAFT");
    const req = await actOnRecommendation(manager, draft.id, { type: "LAUNCH" });
    expect(req.outcome).toBe("approval_requested");
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe("PENDING_APPROVAL");
    const approvalId = req.outcome === "approval_requested" ? req.approval.id : "";
    const launched = await decideAdApproval(owner, approvalId, "approve");
    expect(launched).toMatchObject({ status: "EXECUTED", simulated: true });
    expect(launched.message).toMatch(/simulated/i);
    const c = await prisma.campaign.findUniqueOrThrow({ where: { id: draft.id } });
    expect(c.status).toBe("ACTIVE");
    expect(c.externalId.startsWith("draft_")).toBe(false);
  });

  it("does not claim a launch when Meta fails", async () => {
    const failing = new MockAdsApi();
    failing.createCampaign = async () => {
      throw new Error("Simulated Meta outage");
    };
    const eng = new AdsEngine({ mockApi: failing, log: () => {} });
    const draft = await createDraft(manager, { brandId, adAccountId, name: "P6 Failing", objective: "OUTCOME_TRAFFIC", dailyBudget: 500, budgetLimit: 600 });
    await expect(eng.launchDraft(draft.id)).rejects.toThrow(/did not create/);
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe("DRAFT");
    expect(MAX_STEP_INCREASE_PCT).toBeGreaterThan(0);
  });

  it("keeps ads tenant-isolated", async () => {
    expect((await apiError(getCampaignDetail(demoOwner.organizationId, campaignId))).status).toBe(404);
    expect((await apiError(updateCampaign(demoOwner, campaignId, { status: "PAUSED" }))).status).toBe(404);
    const overview = await getAdsOverview(demoOwner.organizationId, { days: 14 });
    expect(overview.campaigns.map((c) => c.id)).not.toContain(campaignId);
  });
});
