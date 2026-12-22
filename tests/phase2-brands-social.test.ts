/**
 * Phase 2: brand, product, knowledge and social-account services against the
 * dev database. Each run works in the seeded "Rival Tenant" organization on a
 * temporary brand that is deleted afterwards, and checks that the Demo
 * Agency's records can never be read or changed from another tenant.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@aimh/database";
import { createGraphClient, metaConfigFromEnv } from "@aimh/meta";
import { decryptSecret } from "@aimh/shared/server";
import { ApiError } from "@/lib/errors";
import {
  buildBrandGroundingContext,
  createBrand,
  createKnowledge,
  createProduct,
  getBrand,
  listBrands,
  listKnowledge,
  listProducts,
  updateBrand,
  updateProduct,
} from "@/lib/services/brands";
import { createOAuthFlow, readOAuthFlow } from "@/lib/services/meta-oauth";
import {
  checkAccountHealth,
  connectMock,
  disconnectAccount,
  listAccounts,
  saveConnectedAssets,
  setPublishEnabled,
} from "@/lib/services/social-accounts";

const hasDb = Boolean(process.env.DATABASE_URL);
const mockCfg = { ...metaConfigFromEnv(), mode: "mock" as const };

async function expectNotFound(p: Promise<unknown>) {
  const err = await p.then(
    () => null,
    (e) => e,
  );
  expect(err).toBeInstanceOf(ApiError);
  expect((err as ApiError).status).toBe(404);
}

describe.skipIf(!hasDb)("phase 2 services", () => {
  let demoOrg: string;
  let rivalOrg: string;
  let demoBrand: { id: string; name: string };
  let demoProductId: string;
  let demoAccountId: string;
  let testBrandId: string;
  const runTag = `p2-${Date.now()}`;

  beforeAll(async () => {
    demoOrg = (await prisma.organization.findUniqueOrThrow({ where: { slug: "demo-agency" } })).id;
    rivalOrg = (await prisma.organization.findUniqueOrThrow({ where: { slug: "rival-tenant" } })).id;
    demoBrand = await prisma.brand.findFirstOrThrow({ where: { organizationId: demoOrg }, select: { id: true, name: true } });
    demoProductId = (await prisma.product.findFirstOrThrow({ where: { organizationId: demoOrg } })).id;
    demoAccountId = (await prisma.socialAccount.findFirstOrThrow({ where: { organizationId: demoOrg } })).id;
    const brand = await createBrand(rivalOrg, { name: `Test & Co ${runTag}`, industry: "Testing", defaultLanguage: "roman-ur" });
    testBrandId = brand.id;
  });

  afterAll(async () => {
    await prisma.brand.deleteMany({ where: { organizationId: rivalOrg, name: { contains: runTag } } });
    await prisma.$disconnect();
  });

  describe("tenant isolation", () => {
    it("treats another tenant's brand, product and account ids as not found", async () => {
      await expectNotFound(getBrand(rivalOrg, demoBrand.id));
      await expectNotFound(updateBrand(rivalOrg, demoBrand.id, { name: "Hijacked" }));
      await expectNotFound(listProducts(rivalOrg, demoBrand.id));
      await expectNotFound(createProduct(rivalOrg, demoBrand.id, { name: "Injected", sku: "X1", price: 1 }, "PKR"));
      await expectNotFound(updateProduct(rivalOrg, demoProductId, { price: 0 }));
      await expectNotFound(listKnowledge(rivalOrg, demoBrand.id));
      await expectNotFound(createKnowledge(rivalOrg, demoBrand.id, { type: "FAQ", title: "Injected", content: "x" }));
      await expectNotFound(buildBrandGroundingContext(rivalOrg, demoBrand.id));
      await expectNotFound(disconnectAccount(rivalOrg, demoAccountId));
      await expectNotFound(setPublishEnabled(rivalOrg, demoAccountId, false));
      await expectNotFound(checkAccountHealth(rivalOrg, demoAccountId, mockCfg));
      await expectNotFound(connectMock(rivalOrg, demoBrand.id));
      await expectNotFound(saveConnectedAssets(rivalOrg, demoBrand.id, [], { isMock: true }));

      const demoBrandAfter = await prisma.brand.findUniqueOrThrow({ where: { id: demoBrand.id } });
      expect(demoBrandAfter.name).toBe(demoBrand.name);
    });

    it("lists only the tenant's own brands and accounts", async () => {
      const brands = await listBrands(rivalOrg, { includeArchived: true });
      expect(brands.some((b) => b.id === demoBrand.id)).toBe(false);
      const accounts = await listAccounts(rivalOrg);
      expect(accounts.every((a) => a.id !== demoAccountId)).toBe(true);
      expect(await listAccounts(rivalOrg, { brandId: demoBrand.id })).toEqual([]);
    });
  });

  describe("brands", () => {
    it("creates a brand with a unique slug and default agent settings that require approval", async () => {
      const brand = await getBrand(rivalOrg, testBrandId);
      expect(brand.slug).toBe(`test-and-co-${runTag}`);
      const again = await createBrand(rivalOrg, { name: `Test & Co ${runTag}` });
      expect(again.slug).toBe(`test-and-co-${runTag}-2`);
      const settings = await prisma.aiAgentSetting.findMany({ where: { brandId: testBrandId } });
      expect(settings).toHaveLength(7);
      expect(settings.every((s) => s.requireApproval && !s.autoExecute)).toBe(true);
    });

    it("refuses to archive the organization's last active brand", async () => {
      const active = await prisma.brand.findMany({ where: { organizationId: rivalOrg, isActive: true }, select: { id: true } });
      // Archive all but one, then try the last one.
      const [last, ...rest] = active;
      await prisma.brand.updateMany({ where: { id: { in: rest.map((b) => b.id) } }, data: { isActive: false } });
      try {
        const err = await updateBrand(rivalOrg, last!.id, { isActive: false }).catch((e) => e);
        expect(err).toBeInstanceOf(ApiError);
        expect((err as ApiError).status).toBe(400);
      } finally {
        await prisma.brand.updateMany({ where: { id: { in: rest.map((b) => b.id) } }, data: { isActive: true } });
      }
    });
  });

  describe("products & grounding", () => {
    it("tracks price and stock, rejects duplicate SKUs and flags low stock", async () => {
      const p = await createProduct(rivalOrg, testBrandId, { name: "Test Mug", sku: "MUG-1", price: 1499.5, stockQuantity: 12, lowStockThreshold: 3 }, "PKR");
      expect(p).toMatchObject({ price: 1499.5, currency: "PKR", stockQuantity: 12, stockState: "ok" });

      const dup = await createProduct(rivalOrg, testBrandId, { name: "Dup", sku: "mug-1", price: 1 }, "PKR").catch((e) => e);
      expect((dup as ApiError).status).toBe(409);

      const { before, after } = await updateProduct(rivalOrg, p.id, { stockQuantity: 2, price: 1299 });
      expect(before.stockQuantity).toBe(12);
      expect(after).toMatchObject({ stockQuantity: 2, price: 1299, stockState: "low" });

      await updateProduct(rivalOrg, p.id, { stockQuantity: 0 });
      expect((await listProducts(rivalOrg, testBrandId))[0]!.stockState).toBe("out");
    });

    it("grounds AI agents only in the brand's own facts", async () => {
      await createKnowledge(rivalOrg, testBrandId, { type: "FAQ", title: "Do you deliver?", content: "Yes, nationwide in 3-5 days." });
      await createKnowledge(rivalOrg, testBrandId, { type: "OTHER", title: "Hidden draft", content: "secret", isActive: false });
      const ctx = await buildBrandGroundingContext(rivalOrg, testBrandId);
      expect(ctx).toContain("Test Mug (SKU MUG-1): PKR 1299.00, out of stock");
      expect(ctx).toContain("Do you deliver?");
      expect(ctx).toContain("Shipping: Not provided — do not state a shipping policy.");
      expect(ctx).not.toContain("Hidden draft");
      const demoProducts = await prisma.product.findMany({ where: { organizationId: demoOrg }, select: { sku: true } });
      for (const { sku } of demoProducts) expect(ctx).not.toContain(`SKU ${sku})`);
    });
  });

  describe("social accounts (mock mode)", () => {
    it("connects a simulated Page + Instagram account with encrypted tokens", async () => {
      const result = await connectMock(rivalOrg, testBrandId);
      expect(result.connected.map((a) => a.platform).sort()).toEqual(["FACEBOOK", "INSTAGRAM"]);
      expect(result.connected.every((a) => a.isMock && a.tokenStatus === "VALID" && a.publishEnabled)).toBe(true);
      // DTOs never carry the token.
      expect(JSON.stringify(result)).not.toMatch(/accessToken|mock_[0-9a-f]{36}/);
      const row = await prisma.socialAccount.findFirstOrThrow({ where: { brandId: testBrandId, platform: "INSTAGRAM" } });
      expect(row.accessTokenEncrypted).toMatch(/^v1:/);
      expect(decryptSecret(row.accessTokenEncrypted!)).toMatch(/^mock_/);
      expect(row.parentExternalId).toBe(result.connected.find((a) => a.platform === "FACEBOOK")!.externalId);
    });

    it("does not move an account that is connected to another brand", async () => {
      const other = await createBrand(rivalOrg, { name: `Other ${runTag}` });
      const fb = await prisma.socialAccount.findFirstOrThrow({ where: { brandId: testBrandId, platform: "FACEBOOK" } });
      const res = await saveConnectedAssets(
        rivalOrg,
        other.id,
        [{ platform: "FACEBOOK", externalId: fb.externalId, name: "x", username: null, avatarUrl: null, followers: 0, accessToken: "t", tokenExpiresAt: null, scopes: [], parentExternalId: null }],
        { isMock: true },
      );
      expect(res.connected).toHaveLength(0);
      expect(res.skipped).toHaveLength(1);
      expect((await prisma.socialAccount.findUniqueOrThrow({ where: { id: fb.id } })).brandId).toBe(testBrandId);
    });

    it("detects expired tokens, reconnects, and disconnects by destroying the token", async () => {
      const ig = await prisma.socialAccount.findFirstOrThrow({ where: { brandId: testBrandId, platform: "INSTAGRAM" } });
      await prisma.socialAccount.update({ where: { id: ig.id }, data: { tokenExpiresAt: new Date(Date.now() - 60_000) } });

      const health = await checkAccountHealth(rivalOrg, ig.id, mockCfg);
      expect(health.ok).toBe(false);
      expect(health.account).toMatchObject({ status: "EXPIRED", tokenStatus: "EXPIRED", needsReconnect: true });

      const re = await connectMock(rivalOrg, testBrandId, ig.id);
      expect(re.connected).toHaveLength(1);
      expect(re.connected[0]).toMatchObject({ id: ig.id, status: "CONNECTED", tokenStatus: "VALID", externalId: ig.externalId });

      const off = await disconnectAccount(rivalOrg, ig.id);
      expect(off).toMatchObject({ status: "DISCONNECTED", tokenStatus: "MISSING", publishEnabled: false });
      expect((await prisma.socialAccount.findUniqueOrThrow({ where: { id: ig.id } })).accessTokenEncrypted).toBeNull();
      const err = await setPublishEnabled(rivalOrg, ig.id, true).catch((e) => e);
      expect((err as ApiError).status).toBe(400);
    });

    it("rejects reconnecting an account under a different brand", async () => {
      const ig = await prisma.socialAccount.findFirstOrThrow({ where: { brandId: testBrandId, platform: "INSTAGRAM" } });
      const other = await prisma.brand.findFirstOrThrow({ where: { organizationId: rivalOrg, name: `Other ${runTag}` } });
      const err = await connectMock(rivalOrg, other.id, ig.id).catch((e) => e);
      expect((err as ApiError).status).toBe(400);
    });
  });

  describe("Meta OAuth state", () => {
    const session = { userId: "u1", organizationId: "o1" };
    it("accepts the matching state once and rejects tampering, expiry and other users", () => {
      const { flow, cookieValue } = createOAuthFlow({ ...session, brandId: "b1" }, 1_000);
      expect(readOAuthFlow(cookieValue, flow.state, session, 2_000)).toEqual({ ok: true, flow });
      expect(readOAuthFlow(cookieValue, "wrong", session, 2_000)).toEqual({ ok: false, error: "state_mismatch" });
      expect(readOAuthFlow(cookieValue, flow.state, { ...session, userId: "u2" }, 2_000)).toEqual({ ok: false, error: "wrong_user" });
      expect(readOAuthFlow(cookieValue, flow.state, session, 1_000 + 601_000)).toEqual({ ok: false, error: "expired" });
      expect(readOAuthFlow(cookieValue.slice(0, -4) + "AAAA", flow.state, session, 2_000)).toEqual({ ok: false, error: "invalid" });
      expect(readOAuthFlow(undefined, flow.state, session, 2_000)).toEqual({ ok: false, error: "missing" });
    });

    it("builds the consent URL with the state when live mode is configured", () => {
      const url = new URL(createGraphClient({ ...mockCfg, mode: "live", appId: "1", appSecret: "s" }).buildAuthorizationUrl("abc"));
      expect(url.searchParams.get("state")).toBe("abc");
    });
  });
});
