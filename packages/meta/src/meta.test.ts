import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  computeTokenStatus,
  liveConfigProblems,
  META_LOGIN_SCOPES,
  metaConfigFromEnv,
  MetaApiError,
  MetaGraphClient,
  MockMetaClient,
} from "./index";

const DAY = 86_400_000;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function client(fetchImpl: typeof fetch) {
  return new MetaGraphClient({
    appId: "123",
    appSecret: "app-secret",
    graphVersion: "v21.0",
    redirectUri: "http://localhost:3000/api/v1/meta/oauth/callback",
    fetchImpl,
    sleep: async () => {},
  });
}

describe("computeTokenStatus", () => {
  const now = new Date("2026-06-01T00:00:00Z");
  it("classifies tokens", () => {
    expect(computeTokenStatus(false, null, now)).toBe("MISSING");
    expect(computeTokenStatus(true, null, now)).toBe("VALID");
    expect(computeTokenStatus(true, new Date(now.getTime() + 30 * DAY), now)).toBe("VALID");
    expect(computeTokenStatus(true, new Date(now.getTime() + 3 * DAY), now)).toBe("EXPIRING");
    expect(computeTokenStatus(true, new Date(now.getTime() - 1000), now)).toBe("EXPIRED");
  });
});

describe("config", () => {
  it("defaults to mock mode and flags missing live settings", () => {
    const cfg = metaConfigFromEnv({ APP_URL: "https://example.com/" } as NodeJS.ProcessEnv);
    expect(cfg.mode).toBe("mock");
    expect(cfg.redirectUri).toBe("https://example.com/api/v1/meta/oauth/callback");
    expect(liveConfigProblems(cfg)).toEqual(["META_APP_ID is not set", "META_APP_SECRET is not set"]);
  });
});

describe("MetaGraphClient", () => {
  it("builds the official consent dialog URL", () => {
    const url = new URL(client(vi.fn()).buildAuthorizationUrl("state-xyz"));
    expect(url.origin).toBe("https://www.facebook.com");
    expect(url.pathname).toBe("/v21.0/dialog/oauth");
    expect(url.searchParams.get("state")).toBe("state-xyz");
    expect(url.searchParams.get("scope")).toBe(META_LOGIN_SCOPES.join(","));
    expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:3000/api/v1/meta/oauth/callback");
  });

  it("exchanges a code for a long-lived token", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: "short" }))
      .mockResolvedValueOnce(jsonResponse({ access_token: "long", expires_in: 60 * 86400 }));
    const res = await client(fetchImpl).exchangeCodeForLongLivedToken("the-code");
    expect(res.accessToken).toBe("long");
    expect(res.expiresAt!.getTime()).toBeGreaterThan(Date.now() + 59 * DAY);
    const second = new URL(fetchImpl.mock.calls[1]![0] as string);
    expect(second.searchParams.get("grant_type")).toBe("fb_exchange_token");
    expect(second.searchParams.get("fb_exchange_token")).toBe("short");
  });

  it("maps Pages and linked Instagram accounts, signing with appsecret_proof", async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(
      jsonResponse({
        data: [
          {
            id: "p1",
            name: "Noor Organics",
            access_token: "page-token",
            followers_count: 1200,
            picture: { data: { url: "https://cdn.example/p1.jpg" } },
            instagram_business_account: { id: "ig1", username: "noor", followers_count: 5400 },
          },
          { id: "p2", name: "Not granted" },
        ],
      }),
    );
    const assets = await client(fetchImpl).listConnectableAssets("user-token", ["pages_show_list", "instagram_basic"]);
    expect(assets).toHaveLength(2);
    expect(assets[0]).toMatchObject({ platform: "FACEBOOK", externalId: "p1", followers: 1200, tokenExpiresAt: null });
    expect(assets[1]).toMatchObject({ platform: "INSTAGRAM", externalId: "ig1", name: "@noor", parentExternalId: "p1", accessToken: "page-token" });
    const url = new URL(fetchImpl.mock.calls[0]![0] as string);
    expect(url.searchParams.get("appsecret_proof")).toBe(createHmac("sha256", "app-secret").update("user-token").digest("hex"));
  });

  it("skips Instagram accounts when no Instagram permission was granted", async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(
      jsonResponse({ data: [{ id: "p1", name: "Page", access_token: "t", instagram_business_account: { id: "ig1" } }] }),
    );
    const assets = await client(fetchImpl).listConnectableAssets("u", ["pages_show_list"]);
    expect(assets.map((a) => a.platform)).toEqual(["FACEBOOK"]);
  });

  it("retries transient errors and surfaces token errors without retrying", async () => {
    const transient = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: { message: "Temporary", code: 2 } }, 500))
      .mockResolvedValueOnce(jsonResponse({ data: { is_valid: true, expires_at: 0, scopes: ["pages_show_list"] } }));
    const ok = await client(transient).inspectToken("t");
    expect(ok).toEqual({ isValid: true, expiresAt: null, scopes: ["pages_show_list"], error: undefined });
    expect(transient).toHaveBeenCalledTimes(2);

    const expired = vi.fn().mockResolvedValue(jsonResponse({ error: { message: "Session has expired", code: 190, error_subcode: 463 } }, 400));
    const err = await client(expired).getGrantedScopes("t").catch((e) => e);
    expect(err).toBeInstanceOf(MetaApiError);
    expect((err as MetaApiError).isTokenError).toBe(true);
    expect(expired).toHaveBeenCalledTimes(1);
  });

  it("never leaks the token in error messages", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error("connect ECONNREFUSED https://graph.facebook.com/?access_token=SECRET"));
    const err = (await client(fetchImpl).inspectToken("SECRET").catch((e) => e)) as Error;
    expect(err.message).not.toContain("SECRET");
  });
});

describe("MockMetaClient", () => {
  it("simulates a Page with a linked Instagram account", () => {
    const now = new Date("2026-06-01T00:00:00Z");
    const assets = new MockMetaClient(() => now).simulateConnection({ name: "Chai & Co", slug: "chai-and-co" });
    expect(assets.map((a) => a.platform)).toEqual(["FACEBOOK", "INSTAGRAM"]);
    expect(assets[1]!.parentExternalId).toBe(assets[0]!.externalId);
    expect(assets[0]!.tokenExpiresAt!.getTime()).toBe(now.getTime() + 60 * DAY);
    expect(computeTokenStatus(true, assets[0]!.tokenExpiresAt, now)).toBe("VALID");
  });

  it("reports expired simulated tokens", () => {
    const mock = new MockMetaClient(() => new Date("2026-06-01T00:00:00Z"));
    expect(mock.inspectToken(true, new Date("2026-05-01T00:00:00Z"), []).isValid).toBe(false);
    expect(mock.inspectToken(false, null, []).isValid).toBe(false);
  });
});

describe("subscribePage", () => {
  it("subscribes the Page to message and feed webhooks with its own token", async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(jsonResponse({ success: true }));
    await client(fetchImpl).subscribePage("p1", "page-token");
    const [url, init] = fetchImpl.mock.calls[0]! as [string, RequestInit];
    expect(url).toContain("/v21.0/p1/subscribed_apps");
    expect(init.method).toBe("POST");
    const body = init.body as URLSearchParams;
    expect(body.get("subscribed_fields")).toBe("messages,messaging_postbacks,feed");
    expect(body.get("access_token")).toBe("page-token");
  });
});
