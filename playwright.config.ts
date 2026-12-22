import { defineConfig, devices } from "@playwright/test";
import { E2E_SECRETS } from "./e2e/helpers";

/**
 * End-to-end tests: `npm run test:e2e`.
 *
 * Needs the database migrated and seeded with the demo data (`npm run setup`)
 * and a production build (`npm run build`). Playwright starts `npm start`
 * itself with mock AI and mock Meta, or tests an already running app when
 * E2E_BASE_URL is set. Tests create their own records with unique names, so
 * they can run against a dev database more than once.
 */
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3100";
const port = new URL(baseURL).port || "3100";


export default defineConfig({
  testDir: "e2e",
  // One shared database and server: run serially for deterministic counts.
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL,
    trace: "off",
    screenshot: "only-on-failure",
    // Same-origin requests from page.request need an Origin header for the CSRF check.
    extraHTTPHeaders: { origin: baseURL.replace(/\/$/, "") },
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } }, testIgnore: /mobile\.spec/ },
    { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: /mobile\.spec/ },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: `cd apps/web && npx dotenv -e ../../.env -- next start -p ${port}`,
        url: `${baseURL}/api/v1/health`,
        timeout: 120_000,
        reuseExistingServer: !process.env.CI,
        env: {
          APP_URL: baseURL,
          AI_PROVIDER: "mock",
          META_MODE: "mock",
          RATE_LIMIT_LOGIN_PER_MINUTE: "60",
          RATE_LIMIT_API_PER_MINUTE: "600",
          AUTOMATION_API_KEY: E2E_SECRETS.automationKey,
          CRON_SECRET: E2E_SECRETS.cronSecret,
          META_APP_SECRET: E2E_SECRETS.metaAppSecret,
        },
      },
});
