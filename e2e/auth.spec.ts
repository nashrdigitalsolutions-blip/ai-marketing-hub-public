import { expect, test } from "@playwright/test";
import { DEMO_PASSWORD, watchErrors } from "./helpers";

test.describe("authentication", () => {
  test("sends signed-out visitors to the login page and back afterwards", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/approvals");
    await expect(page).toHaveURL(/\/login\?next=%2Fapprovals/);

    await page.fill("#email", "viewer@demo.local");
    await page.fill("#password", DEMO_PASSWORD);
    await page.click("button[type=submit]");
    await expect(page).toHaveURL(/\/approvals/);
    await expect(page.getByRole("heading", { level: 1, name: "Approval Center" })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("rejects wrong credentials without saying which part was wrong", async ({ page }) => {
    await page.goto("/login");
    await page.fill("#email", `nobody-${Date.now()}@demo.local`);
    await page.fill("#password", "not-the-password");
    await page.click("button[type=submit]");
    await expect(page.getByText(/invalid email or password/i)).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test("signing out ends the session on the server", async ({ page }) => {
    await page.goto("/login");
    await page.fill("#email", "agent@demo.local");
    await page.fill("#password", DEMO_PASSWORD);
    await page.click("button[type=submit]");
    await expect(page).toHaveURL(/\/dashboard/);

    const cookies = await page.context().cookies();
    const res = await page.request.post("/api/v1/auth/logout");
    expect(res.ok()).toBe(true);

    // The old cookie no longer works, even if a client kept it.
    await page.context().addCookies(cookies);
    const me = await page.request.get("/api/v1/auth/me");
    expect(me.status()).toBe(401);
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login/);
  });

  test("the session cookie is httpOnly and SameSite", async ({ page }) => {
    await page.goto("/login");
    await page.fill("#email", "viewer@demo.local");
    await page.fill("#password", DEMO_PASSWORD);
    await page.click("button[type=submit]");
    await expect(page).toHaveURL(/\/dashboard/);
    const session = (await page.context().cookies()).find((c) => c.httpOnly);
    expect(session, "a session cookie is set").toBeTruthy();
    expect(session!.sameSite).toBe("Lax");
    expect(await page.evaluate(() => document.cookie)).not.toContain(session!.value);
  });
});
