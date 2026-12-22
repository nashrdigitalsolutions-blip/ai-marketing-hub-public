import { expect, test } from "@playwright/test";
import { api, authFile, firstBrandWithAccount, uid, watchErrors } from "./helpers";

interface Post {
  id: string;
  title: string;
  status: string;
}

test.describe("content → approval → publishing", () => {
  test.use({ storageState: authFile("owner") });

  test("a draft is approved in the Approval Center and published (simulated)", async ({ page }) => {
    const errors = watchErrors(page);
    const { brand, account } = await firstBrandWithAccount(page.request);
    const title = `E2E launch post ${uid()}`;

    const { post } = await api<{ post: Post }>(
      await page.request.post("/api/v1/posts", {
        data: { brandId: brand.id, title, caption: "Our new collection is here. Visit the store to see it.", hashtags: ["newarrivals"] },
      }),
      201,
    );
    expect(post.status).toBe("DRAFT");
    await api(await page.request.post(`/api/v1/posts/${post.id}/submit`));

    const list = await api<{ items: { id: string; title: string; status: string }[] }>(
      await page.request.get(`/api/v1/approvals?status=PENDING&q=${encodeURIComponent(title)}`),
    );
    expect(list.items).toHaveLength(1);
    const approvalId = list.items[0]!.id;

    // Decide in the UI: the sheet opens from the link a notification would use.
    await page.goto(`/approvals?id=${approvalId}`);
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByText(title).first()).toBeVisible();
    await expect(sheet.getByText("Our new collection is here.").first()).toBeVisible();
    const [decided] = await Promise.all([
      page.waitForResponse((r) => r.url().includes(`/api/v1/approvals/${approvalId}/decide`)),
      sheet.getByRole("button", { name: "Approve", exact: true }).click(),
    ]);
    expect(decided.status()).toBe(200);
    await expect(sheet.getByText("Approved", { exact: true }).first()).toBeVisible();

    const approved = await api<{ post: Post }>(await page.request.get(`/api/v1/posts/${post.id}`));
    expect(approved.post.status).toBe("APPROVED");

    const published = await api<{ post: Post; outcomes: string[] }>(
      await page.request.post(`/api/v1/posts/${post.id}/publish`, { data: { accountIds: [account.id] } }),
    );
    expect(published.post.status).toBe("PUBLISHED");

    // Publishing twice is refused: nothing goes out a second time.
    const again = await page.request.post(`/api/v1/posts/${post.id}/publish`, { data: { accountIds: [account.id] } });
    expect(again.ok()).toBe(false);
    expect(errors).toEqual([]);
  });

  test("a rejected draft goes back to the author with the note", async ({ page }) => {
    const { brand } = await firstBrandWithAccount(page.request);
    const title = `E2E rejected post ${uid()}`;
    const { post } = await api<{ post: Post }>(await page.request.post("/api/v1/posts", { data: { brandId: brand.id, title, caption: "Draft caption" } }), 201);
    await api(await page.request.post(`/api/v1/posts/${post.id}/submit`));
    const { items } = await api<{ items: { id: string }[] }>(await page.request.get(`/api/v1/approvals?status=PENDING&q=${encodeURIComponent(title)}`));

    await page.goto(`/approvals?id=${items[0]!.id}`);
    const sheet = page.getByRole("dialog");
    await sheet.getByPlaceholder(/note/i).fill("Please add the price list link.");
    const [decided] = await Promise.all([
      page.waitForResponse((r) => r.url().includes(`/api/v1/approvals/${items[0]!.id}/decide`)),
      sheet.getByRole("button", { name: "Reject", exact: true }).click(),
    ]);
    expect(decided.status()).toBe(200);

    const after = await api<{ post: Post }>(await page.request.get(`/api/v1/posts/${post.id}`));
    expect(after.post.status).toBe("REJECTED");
  });
});

test.describe("inbox", () => {
  test.use({ storageState: authFile("agent") });

  test("a simulated customer message shows up in the Unified Inbox", async ({ page }) => {
    const errors = watchErrors(page);
    const { account } = await firstBrandWithAccount(page.request);
    const customerName = `E2E Customer ${uid()}`;
    const text = "Do you deliver to Lahore? How long does it take?";
    const result = await api<{ conversationId: string }>(
      await page.request.post("/api/v1/inbox/simulate", {
        data: { socialAccountId: account.id, channel: account.platform === "FACEBOOK" ? "MESSENGER" : "INSTAGRAM_DM", customerName, text },
      }),
      201,
    );

    await page.goto(`/inbox?c=${result.conversationId}`);
    await expect(page.getByText(customerName).first()).toBeVisible();
    await expect(page.getByText(text).first()).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test.describe("automations and reports", () => {
  test.use({ storageState: authFile("owner") });

  test("a workflow can be run by hand and is logged", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/automations");
    const card = page.locator("div", { has: page.getByText("Approval Notifications", { exact: true }) }).filter({ has: page.getByRole("button", { name: "Run now" }) }).last();
    await card.getByRole("button", { name: "Run now" }).click();
    await expect(page.getByText(/Approval Notifications: /).first()).toBeVisible();

    const { logs } = await api<{ logs: unknown[] }>(await page.request.get("/api/v1/automations/logs?workflow=approval-notifications"));
    expect(logs.length).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });

  test("a daily report can be generated and marks simulated data", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/analytics");
    const button = page.getByRole("button", { name: /^(Generate|Regenerate)$/ });
    await button.click();
    await expect(page.getByText(/simulated/i).first()).toBeVisible();
    const reports = await api<{ reports: { period: string; simulated: boolean }[] }>(await page.request.get("/api/v1/reports?period=DAILY"));
    expect(reports.reports.length).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });

  test("a viewer can read analytics but cannot run workflows", async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: authFile("viewer") });
    const page = await ctx.newPage();
    await page.goto("/automations");
    await expect(page.getByRole("heading", { level: 1, name: "Automation Workflows" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Run now" })).toHaveCount(0);
    await page.goto("/analytics");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: /^(Generate|Regenerate)$/ })).toHaveCount(0);
    await ctx.close();
  });
});
