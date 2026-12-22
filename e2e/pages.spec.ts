import { expect, test } from "@playwright/test";
import { authFile, PAGES, watchErrors } from "./helpers";


test.describe("every page loads cleanly", () => {
  test.use({ storageState: authFile("owner") });

  for (const [path, heading] of PAGES) {
    test(`${path} renders without errors or CSP violations`, async ({ page }) => {
      const errors = watchErrors(page);
      const res = await page.goto(path);
      expect(res?.status()).toBe(200);
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
      await page.waitForLoadState("networkidle");
      expect(errors).toEqual([]);
    });
  }
});

test.describe("simulated data is labelled", () => {
  test.use({ storageState: authFile("owner") });

  test("mock mode is announced in the app shell", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page.getByText(/mock social api mode/i).first()).toBeVisible();
  });
});

test.describe("pages respect roles", () => {
  test("a viewer is shown read-only settings", async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: authFile("viewer") });
    const page = await ctx.newPage();
    await page.goto("/settings");
    await expect(page.getByRole("heading", { level: 1, name: /settings/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /invite/i })).toHaveCount(0);
    await ctx.close();
  });
});
