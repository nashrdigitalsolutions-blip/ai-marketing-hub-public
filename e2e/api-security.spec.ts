import crypto from "node:crypto";
import { expect, request as pwRequest, test, type APIRequestContext } from "@playwright/test";
import { api, authFile, E2E_SECRETS, OWN_SERVER, type Brand, type Role } from "./helpers";

let contexts: APIRequestContext[] = [];
async function as(role: Role | "rival" | "anonymous", baseURL: string) {
  const ctx = await pwRequest.newContext({
    baseURL,
    extraHTTPHeaders: { origin: baseURL },
    storageState: role === "anonymous" ? undefined : authFile(role),
  });
  contexts.push(ctx);
  return ctx;
}
test.afterEach(async () => {
  await Promise.all(contexts.map((c) => c.dispose()));
  contexts = [];
});

test.describe("API security", () => {
  test("requires a session for every non-public endpoint", async ({ baseURL }) => {
    const anon = await as("anonymous", baseURL!);
    for (const path of ["/api/v1/brands", "/api/v1/posts", "/api/v1/approvals", "/api/v1/leads", "/api/v1/inbox/conversations", "/api/v1/analytics", "/api/v1/audit-logs"]) {
      expect((await anon.get(path)).status(), path).toBe(401);
    }
    expect((await anon.post("/api/v1/brands", { data: { name: "x" } })).status()).toBe(401);
    // Public health check reveals nothing beyond up/down.
    const health = await api<Record<string, unknown>>(await anon.get("/api/v1/health"));
    expect(Object.keys(health).sort()).toEqual(["database", "status"]);
  });

  test("sends security headers and never caches API responses", async ({ baseURL }) => {
    const anon = await as("anonymous", baseURL!);
    const page = await anon.get("/login");
    const h = page.headers();
    expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(h["content-security-policy"]).toContain("object-src 'none'");
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(h["x-powered-by"]).toBeUndefined();
    const apiRes = await anon.get("/api/v1/health");
    expect(apiRes.headers()["cache-control"]).toContain("no-store");
  });

  test("rejects cross-site writes, oversized bodies and invalid input", async ({ baseURL }) => {
    const owner = await as("owner", baseURL!);
    const evil = await owner.post("/api/v1/brands", { data: { name: "CSRF" }, headers: { origin: "https://evil.example" } });
    expect(evil.status()).toBe(403);

    const big = await owner.post("/api/v1/brands", { data: { name: "x".repeat(300_000) } });
    expect(big.status()).toBe(400);

    const invalid = await owner.post("/api/v1/brands", { data: {} });
    expect(invalid.status()).toBe(422);
    expect((await invalid.json()).error.code).toBe("validation_error");
  });

  test("enforces roles on the server, not only in the UI", async ({ baseURL }) => {
    const viewer = await as("viewer", baseURL!);
    expect((await viewer.post("/api/v1/brands", { data: { name: "Viewer brand" } })).status()).toBe(403);
    expect((await viewer.get("/api/v1/audit-logs")).status()).toBe(403);

    const agent = await as("agent", baseURL!);
    expect((await agent.patch("/api/v1/automations/daily-report", { data: { isActive: false } })).status()).toBe(403);
    expect((await agent.post("/api/v1/approvals/bulk", { data: { ids: ["x"], decision: "approve" } })).status()).toBe(403);

    // Financial approvals need an owner or admin; managers are refused by the server.
    const owner = await as("owner", baseURL!);
    const pending = await api<{ items: { id: string; type: string }[] }>(await owner.get("/api/v1/approvals?status=PENDING&limit=100"));
    const financial = pending.items.find((a) => ["AD_CAMPAIGN", "BUDGET_CHANGE", "SALES_OFFER"].includes(a.type));
    test.skip(!financial, "no pending financial approval in this database");
    const manager = await as("manager", baseURL!);
    const res = await manager.post(`/api/v1/approvals/${financial!.id}/decide`, { data: { decision: "approve" } });
    expect(res.status()).toBe(403);
  });

  test("keeps tenants apart", async ({ baseURL }) => {
    const owner = await as("owner", baseURL!);
    const rival = await as("rival", baseURL!);
    const { brands } = await api<{ brands: Brand[] }>(await owner.get("/api/v1/brands"));
    const demoBrand = brands[0]!;
    const rivalBrands = await api<{ brands: Brand[] }>(await rival.get("/api/v1/brands"));
    expect(rivalBrands.brands.map((b) => b.name)).toEqual(["Rival Brand"]);

    expect((await rival.get(`/api/v1/brands/${demoBrand.id}`)).status()).toBe(404);
    expect((await rival.patch(`/api/v1/brands/${demoBrand.id}`, { data: { name: "Taken over" } })).status()).toBe(404);

    const { items } = await api<{ items: { id: string }[] }>(await owner.get("/api/v1/approvals?limit=5"));
    if (items[0]) expect((await rival.get(`/api/v1/approvals/${items[0].id}`)).status()).toBe(404);
    const rivalApprovals = await api<{ items: { id: string }[] }>(await rival.get("/api/v1/approvals?limit=100"));
    expect(rivalApprovals.items.filter((a) => items.some((i) => i.id === a.id))).toEqual([]);
  });

  test("protects machine endpoints with their own secrets", async ({ baseURL }) => {
    const anon = await as("anonymous", baseURL!);
    expect([401, 503]).toContain((await anon.post("/api/v1/automation/workflows/daily-report/run")).status());
    expect([401, 503]).toContain(
      (await anon.post("/api/v1/automation/workflows/daily-report/run", { headers: { authorization: "Bearer wrong-key-wrong-key-wrong-key" } })).status(),
    );
    expect([401, 503]).toContain((await anon.get("/api/v1/cron/publish")).status());
    expect([401, 503]).toContain(
      (await anon.post("/api/v1/meta/webhooks", { data: { object: "page", entry: [] }, headers: { "x-hub-signature-256": "sha256=00" } })).status(),
    );
    const verify = await anon.get("/api/v1/meta/webhooks?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=123");
    expect(await verify.text()).not.toBe("123");
  });

  test("accepts correctly signed machine requests", async ({ baseURL }) => {
    test.skip(!OWN_SERVER, "needs the test secrets the e2e server is started with");
    const anon = await as("anonymous", baseURL!);

    const run = await anon.post("/api/v1/automation/workflows/approval-notifications/run", {
      headers: { authorization: `Bearer ${E2E_SECRETS.automationKey}` },
    });
    expect(run.status(), await run.text()).toBe(200);

    const body = JSON.stringify({ object: "page", entry: [] });
    const sig = "sha256=" + crypto.createHmac("sha256", E2E_SECRETS.metaAppSecret).update(body).digest("hex");
    const hook = await anon.post("/api/v1/meta/webhooks", { data: body, headers: { "content-type": "application/json", "x-hub-signature-256": sig } });
    expect(hook.status(), await hook.text()).toBe(200);
  });
});
