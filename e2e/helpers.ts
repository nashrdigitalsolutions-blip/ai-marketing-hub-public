import path from "node:path";
import { expect, type APIRequestContext, type Page } from "@playwright/test";

/**
 * Test-only values the e2e server is started with (see playwright.config.ts).
 * Specs that need them skip when testing an app started elsewhere (E2E_BASE_URL).
 */
export const E2E_SECRETS = {
  automationKey: "e2e-automation-key-0123456789abcdef",
  cronSecret: "e2e-cron-secret-0123456789",
  metaAppSecret: "e2e-meta-app-secret",
};
export const OWN_SERVER = !process.env.E2E_BASE_URL;

/** The password the demo data was seeded with (see DEMO_PASSWORD in .env.example). */
export const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? "";
if (!DEMO_PASSWORD) throw new Error("Set DEMO_PASSWORD to the password used when seeding the demo data");
export const ROLES = ["owner", "admin", "manager", "agent", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export const authFile = (role: Role | "rival") => path.join(__dirname, ".auth", `${role}.json`);
export const emailFor = (role: Role | "rival") => (role === "rival" ? "owner@rival.local" : `${role}@demo.local`);

/** A short unique suffix so every run creates its own records. */
export const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Parse a JSON API response and fail with its body when the status is unexpected. */
export async function api<T = Record<string, unknown>>(res: Awaited<ReturnType<APIRequestContext["get"]>>, status = 200): Promise<T> {
  const text = await res.text();
  expect(res.status(), `${res.url()} → ${text.slice(0, 300)}`).toBe(status);
  return JSON.parse(text) as T;
}

/** Collects console errors, page errors and CSP violations while a test runs. */
export function watchErrors(page: Page) {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const text = m.text();
    // Expected 4xx from API calls that a test triggers on purpose are logged by the browser.
    if (/Failed to load resource: the server responded with a status of 4\d\d/.test(text)) return;
    problems.push(`console: ${text}`);
  });
  return problems;
}

export interface Brand {
  id: string;
  name: string;
}
export interface Account {
  id: string;
  name: string;
  platform: string;
  isSelected?: boolean;
  tokenStatus?: string;
}

export async function firstBrandWithAccount(request: APIRequestContext) {
  const { brands } = await api<{ brands: Brand[] }>(await request.get("/api/v1/brands"));
  for (const brand of brands) {
    const { accounts } = await api<{ accounts: Account[] }>(await request.get(`/api/v1/social-accounts?brandId=${brand.id}`));
    const account = accounts.find((a) => a.tokenStatus !== "EXPIRED" && a.tokenStatus !== "REVOKED");
    if (account) return { brand, account };
  }
  throw new Error("No brand with a usable account: run `npm run setup` to seed the demo data");
}

/** Every page in the sidebar, with the heading it must show. */
export const PAGES: [path: string, heading: RegExp][] = [
  // The dashboard greets the user by name ("Good morning, Sara").
  ["/dashboard", /^good (morning|afternoon|evening)/i],
  ["/accounts", /social accounts/i],
  ["/content", /content studio/i],
  ["/calendar", /calendar/i],
  ["/inbox", /inbox/i],
  ["/comments", /comments/i],
  ["/agents", /ai agents/i],
  ["/leads", /leads/i],
  ["/pipeline", /pipeline/i],
  ["/ads", /ad campaigns/i],
  ["/analytics", /analytics/i],
  ["/approvals", /approval center/i],
  ["/knowledge", /brand knowledge/i],
  ["/automations", /automation workflows/i],
  ["/settings", /settings/i],
];
