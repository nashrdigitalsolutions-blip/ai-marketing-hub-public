/**
 * Phase 7: Approval Center, AI reports and automation workflows, against the
 * dev database. Runs in the seeded "Rival Tenant" organization on a temporary
 * brand; everything it creates is deleted afterwards.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { prisma, Prisma } from "@aimh/database";
import { AccountHealthMonitor, ApprovalSweeper, ReportEngine } from "@aimh/analytics";
import type { AiProvider } from "@aimh/ai";
import { MAX_ATTEMPTS, Publisher } from "@aimh/publisher";
import { createPostSchema } from "@aimh/shared";
import { ApiError } from "@/lib/errors";
import { authorizeAutomation } from "@/lib/automation-auth";
import { createBrand } from "@/lib/services/brands";
import { connectMock } from "@/lib/services/social-accounts";
import { createPost, submitForApproval } from "@/lib/services/posts";
import { connectMockAdAccount, type Actor } from "@/lib/services/ads";
import { bulkDecide, decideApproval, editApproval, getApproval, listApprovals } from "@/lib/services/approvals";
import { runWorkflow } from "@/lib/services/automations";

const hasDb = Boolean(process.env.DATABASE_URL);

async function apiError(p: Promise<unknown>): Promise<ApiError> {
  const err = await p.then(
    () => null,
    (e) => e,
  );
  expect(err).toBeInstanceOf(ApiError);
  return err as ApiError;
}

/** A model stand-in that returns a fixed answer. */
function fakeAi(text: string): AiProvider {
  return {
    name: "ollama",
    chat: async () => ({ text, model: "test-model", provider: "ollama", simulated: false, durationMs: 1 }),
    listModels: async () => [],
    health: async () => ({ provider: "ollama", ok: true, models: [], configuredModel: "x", modelAvailable: true }),
  };
}

describe.skipIf(!hasDb)("phase 7 approvals, reports and automations", () => {
  let rivalOrg: string;
  let ownerId: string;
  let brandId: string;
  let owner: Actor;
  let manager: Actor;
  let accountIds: string[];
  let previousLimit: Prisma.Decimal;
  const started = new Date();
  const createdWorkflowIds: string[] = [];

  const approval = (data: Partial<Prisma.ApprovalUncheckedCreateInput> & Pick<Prisma.ApprovalUncheckedCreateInput, "type" | "title">) =>
    prisma.approval.create({ data: { organizationId: rivalOrg, brandId, riskLevel: "MEDIUM", ...data } });

  beforeAll(async () => {
    const org = await prisma.organization.findUniqueOrThrow({ where: { slug: "rival-tenant" } });
    rivalOrg = org.id;
    previousLimit = org.adSpendDailyLimit;
    await prisma.organization.update({ where: { id: rivalOrg }, data: { adSpendDailyLimit: new Prisma.Decimal(0) } });
    ownerId = (await prisma.user.findFirstOrThrow({ where: { organizationId: rivalOrg, role: { in: ["OWNER", "ADMIN"] } } })).id;
    owner = { organizationId: rivalOrg, userId: ownerId, role: "OWNER" };
    manager = { organizationId: rivalOrg, userId: ownerId, role: "MANAGER" };
    const brand = await createBrand(rivalOrg, { name: `P7 Approvals ${Date.now()}`, primaryColor: "#225588", defaultLanguage: "en" } as never);
    brandId = brand.id;
    const conn = await connectMock(rivalOrg, brandId);
    accountIds = conn.connected.map((a) => a.id);
  });

  afterAll(async () => {
    if (!rivalOrg) return;
    await prisma.organization.update({ where: { id: rivalOrg }, data: { adSpendDailyLimit: previousLimit } });
    await prisma.notification.deleteMany({ where: { organizationId: rivalOrg, createdAt: { gte: started } } });
    await prisma.approval.deleteMany({ where: { organizationId: rivalOrg, createdAt: { gte: started } } });
    await prisma.marketingReport.deleteMany({ where: { organizationId: rivalOrg } });
    await prisma.automationLog.deleteMany({ where: { organizationId: rivalOrg, createdAt: { gte: started } } });
    if (createdWorkflowIds.length) await prisma.automationWorkflow.deleteMany({ where: { id: { in: createdWorkflowIds } } });
    if (brandId) await prisma.brand.delete({ where: { id: brandId } }).catch(() => {});
  });

  it("lists a submitted post, lets an approver edit the caption, then approve it", async () => {
    const post = await createPost(rivalOrg, ownerId, createPostSchema.parse({ brandId, title: "P7 post", caption: "Original caption" }));
    await submitForApproval(rivalOrg, ownerId, post.id);
    const list = await listApprovals(owner, { view: "pending", page: 1, limit: 50, brandId, type: "CONTENT_PUBLISH" });
    const item = list.items.find((i) => i.entityId === post.id)!;
    expect(item).toMatchObject({ type: "CONTENT_PUBLISH", status: "PENDING", canDecide: true, financial: false });
    expect(list.summary.pending).toBeGreaterThan(0);

    const detail = await getApproval(owner, item.id);
    expect(detail.preview.kind).toBe("post");

    const edited = await editApproval(owner, item.id, { caption: "Edited by the approver" });
    expect(edited.changes).toEqual(["caption"]);
    expect(edited.approval.edited).toBe(true);
    expect((await prisma.post.findUniqueOrThrow({ where: { id: post.id } })).status).toBe("PENDING_APPROVAL");

    const r = await decideApproval(manager, item.id, { decision: "approve", note: "Looks good" });
    expect(r.status).toBe("APPROVED");
    const p = await prisma.post.findUniqueOrThrow({ where: { id: post.id } });
    expect(p).toMatchObject({ status: "APPROVED", caption: "Edited by the approver" });
    expect((await apiError(decideApproval(owner, item.id, { decision: "reject" }))).status).toBe(409);
  });

  it("keeps money and offers for owners and admins, and creates a follow-up task instead of messaging the customer", async () => {
    const a = await approval({ type: "SALES_OFFER", title: "Offer 10% to a bulk buyer", summary: "10% off 3 items", riskLevel: "HIGH", payload: { requestedDiscountPercent: 10 } });
    const forbidden = await apiError(decideApproval(manager, a.id, { decision: "approve" }));
    expect(forbidden.status).toBe(403);
    expect((await getApproval(manager, a.id)).decideBlockedReason).toMatch(/owners and admins/);

    const bulk = await apiError(bulkDecide(owner, [a.id], "approve"));
    expect(bulk.status).toBe(400);

    const before = await prisma.task.count({ where: { brandId } });
    const r = await decideApproval(owner, a.id, { decision: "approve", edit: { summary: "8% off 3 items" } });
    expect(r.status).toBe("APPROVED");
    expect(r.message).toMatch(/Nothing was sent to the customer automatically/);
    expect((await prisma.approval.findUniqueOrThrow({ where: { id: a.id } })).summary).toBe("8% off 3 items");
    expect(await prisma.task.count({ where: { brandId } })).toBe(before + 1);
  });

  it("checks the budget limit when an approver edits an increase, then executes it (simulated)", async () => {
    const { accountId } = await connectMockAdAccount(rivalOrg, brandId);
    const c = await prisma.campaign.findFirstOrThrow({ where: { adAccountRefId: accountId, dailyBudget: { not: null } } });
    const current = Number(c.dailyBudget);
    await prisma.campaign.update({ where: { id: c.id }, data: { budgetLimit: new Prisma.Decimal(current * 1.5) } });
    const a = await approval({
      type: "BUDGET_CHANGE",
      title: "Increase budget",
      riskLevel: "HIGH",
      entityType: "campaign",
      entityId: c.id,
      requestedByAgent: "Ads Agent",
      payload: { action: "INCREASE_BUDGET", campaignId: c.id, currency: c.currency, currentDailyBudget: current, proposedDailyBudget: Math.round(current * 1.1), changePercent: 10, source: "agent" },
    });
    expect((await getApproval(owner, a.id)).preview.kind).toBe("campaign");
    expect((await apiError(editApproval(owner, a.id, { proposedDailyBudget: current * 3 }))).message).toMatch(/Budget limit/);
    expect((await apiError(editApproval(owner, a.id, { proposedDailyBudget: current - 1 }))).message).toMatch(/higher than the current budget/);

    const target = Math.round(current * 1.15);
    await editApproval(owner, a.id, { proposedDailyBudget: target });
    const r = await decideApproval(owner, a.id, { decision: "approve" });
    expect(r.status).toBe("EXECUTED");
    expect(r.simulated).toBe(true);
    expect(Number((await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } })).dailyBudget)).toBe(target);
  });

  it("expires overdue requests instead of deciding them, and announces new ones to approvers once", async () => {
    const overdue = await approval({ type: "CUSTOMER_ACTION", title: "Overdue action", expiresAt: new Date(Date.now() - 60_000), notifiedAt: new Date() });
    expect((await apiError(decideApproval(owner, overdue.id, { decision: "approve" }))).status).toBe(409);
    expect((await prisma.approval.findUniqueOrThrow({ where: { id: overdue.id } })).status).toBe("EXPIRED");

    const fresh = await approval({ type: "AD_CAMPAIGN", title: "Launch spring campaign", riskLevel: "HIGH" });
    const sweeper = new ApprovalSweeper();
    const r1 = await sweeper.run({ organizationId: rivalOrg });
    expect(r1.announced.map((x) => x.id)).toContain(fresh.id);
    const notes = await prisma.notification.findMany({ where: { entityId: fresh.id, type: "approval.requested" }, include: { user: { select: { role: true } } } });
    expect(notes.length).toBeGreaterThan(0);
    // Financial: only roles that may decide it are told.
    expect(notes.every((n) => n.user.role === "OWNER" || n.user.role === "ADMIN")).toBe(true);
    const r2 = await sweeper.run({ organizationId: rivalOrg });
    expect(r2.announced.map((x) => x.id)).not.toContain(fresh.id);
  });

  it("writes a report from the data and keeps only a grounded AI narrative", async () => {
    const invented = new ReportEngine({ ai: { provider: fakeAi("Revenue grew 73% to PKR 999,999 thanks to our amazing new campaign this week. Keep it up."), model: "test-model" } });
    const r1 = await invented.generate(rivalOrg, { period: "WEEKLY", trigger: "USER", userId: ownerId });
    expect(r1).toMatchObject({ generatedBy: "rules", narrative: null, scope: "all", period: "WEEKLY" });
    expect((r1.sections as { aiNotice?: string }).aiNotice).toMatch(/not in the data/);

    const grounded = new ReportEngine({ ai: { provider: fakeAi("This week was quiet: keep the current plan and check the Approval Center for anything waiting."), model: "test-model" } });
    const r2 = await grounded.generate(rivalOrg, { period: "WEEKLY", trigger: "USER" });
    expect(r2.id).toBe(r1.id); // same window → replaced, not duplicated
    expect(r2).toMatchObject({ generatedBy: "ai", aiModel: "test-model" });
    expect(r2.narrative).toMatch(/quiet/);
    expect(await prisma.marketingReport.count({ where: { organizationId: rivalOrg, period: "WEEKLY" } })).toBe(1);
  });

  it("runs workflows only where they are turned on and records each manual run", async () => {
    const wf = await prisma.automationWorkflow.upsert({
      where: { organizationId_key: { organizationId: rivalOrg, key: "approval-notifications" } },
      create: { organizationId: rivalOrg, key: "approval-notifications", name: "Approval Notifications", trigger: "EVENT", isActive: true },
      update: { isActive: true },
    });
    if (wf.createdAt >= started) createdWorkflowIds.push(wf.id);

    const [run] = await runWorkflow("approval-notifications", { organizationId: rivalOrg, trigger: "MANUAL" });
    expect(run!.status).toBe("SUCCESS");
    const log = await prisma.automationLog.findFirst({ where: { workflowId: wf.id, event: "approval-notifications.run" }, orderBy: { createdAt: "desc" } });
    expect(log?.message).toMatch(/Run by a team member/);
    expect((await prisma.automationWorkflow.findUniqueOrThrow({ where: { id: wf.id } })).lastStatus).toBe("SUCCESS");

    await prisma.automationWorkflow.update({ where: { id: wf.id }, data: { isActive: false } });
    expect((await apiError(runWorkflow("approval-notifications", { organizationId: rivalOrg, trigger: "MANUAL" }))).status).toBe(409);
    const [skipped] = await runWorkflow("approval-notifications", { organizationId: rivalOrg, trigger: "AUTOMATION" });
    expect(skipped!.status).toBe("SKIPPED");
    await prisma.automationWorkflow.update({ where: { id: wf.id }, data: { isActive: true } });
  });

  it("protects the n8n endpoints with AUTOMATION_API_KEY", () => {
    const prev = process.env.AUTOMATION_API_KEY;
    const req = (h: Record<string, string>) => new NextRequest("http://localhost/api/v1/automation/workflows/daily-report/run", { method: "POST", headers: h });
    try {
      process.env.AUTOMATION_API_KEY = "short";
      expect(() => authorizeAutomation(req({ authorization: "Bearer short" }))).toThrow(/not configured/);
      process.env.AUTOMATION_API_KEY = "k".repeat(40);
      expect(() => authorizeAutomation(req({}))).toThrow(ApiError);
      expect(() => authorizeAutomation(req({ authorization: `Bearer ${"x".repeat(40)}` }))).toThrow(/Invalid automation API key/);
      expect(() => authorizeAutomation(req({ authorization: `Bearer ${"k".repeat(40)}` }))).not.toThrow();
    } finally {
      process.env.AUTOMATION_API_KEY = prev;
    }
  });

  it("retries a publication that failed for a temporary reason once, but never one that may already be live", async () => {
    const post = await createPost(rivalOrg, ownerId, createPostSchema.parse({ brandId, title: "P7 retry", caption: "Retry me" }));
    const [a1, a2] = accountIds;
    const mk = (accountId: string, lastError: string) =>
      prisma.postPublication.create({
        data: { organizationId: rivalOrg, postId: post.id, socialAccountId: accountId, status: "FAILED", attempts: MAX_ATTEMPTS, lastError, isMock: true, scheduledAt: new Date(), idempotencyKey: `${post.id}:${accountId}` },
      });
    const transient = await mk(a1!, "Meta is temporarily unavailable (code 2)");
    const unknown = await mk(a2!, "Timed out. The post may or may not have been published — check the account before retrying.");
    // Pretend an hour has passed since they failed.
    const publisher = new Publisher({ now: () => new Date(Date.now() + 3_600_000), log: () => {} });
    const r = await publisher.requeueFailed({ organizationId: rivalOrg });
    expect(r.requeued).toBeGreaterThanOrEqual(1);
    expect((await prisma.postPublication.findUniqueOrThrow({ where: { id: transient.id } })).status).toBe("PENDING");
    expect((await prisma.postPublication.findUniqueOrThrow({ where: { id: unknown.id } })).status).toBe("FAILED");
  });

  it("warns before an account's access expires", async () => {
    const acc = accountIds[0]!;
    await prisma.socialAccount.update({ where: { id: acc }, data: { tokenStatus: "VALID", tokenExpiresAt: new Date(Date.now() + 2 * 86_400_000) } });
    const r = await new AccountHealthMonitor({ log: () => {} }).run({ organizationId: rivalOrg });
    expect(r.alerts.find((a) => a.accountId === acc)).toMatchObject({ status: "EXPIRING", kind: "social" });
    expect((await prisma.socialAccount.findUniqueOrThrow({ where: { id: acc } })).tokenStatus).toBe("EXPIRING");
    expect(await prisma.notification.count({ where: { entityId: acc, type: "account.expiring" } })).toBeGreaterThan(0);
  });

  it("never shows one workspace's approvals to another", async () => {
    const demo = await prisma.organization.findUniqueOrThrow({ where: { slug: "demo-agency" } });
    const demoApproval = await prisma.approval.findFirstOrThrow({ where: { organizationId: demo.id } });
    expect((await apiError(getApproval(owner, demoApproval.id))).status).toBe(404);
    expect((await apiError(decideApproval(owner, demoApproval.id, { decision: "reject" }))).status).toBe(404);
    const list = await listApprovals(owner, { view: "all", page: 1, limit: 100 });
    expect(list.items.every((i) => i.id !== demoApproval.id)).toBe(true);
  });
});
