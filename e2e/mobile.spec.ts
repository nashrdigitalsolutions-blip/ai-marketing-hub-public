import { expect, test } from "@playwright/test";
import { authFile, PAGES, watchErrors } from "./helpers";

test.use({ storageState: authFile("owner") });

for (const [path, heading] of PAGES) {
  test(`${path} fits a phone screen`, async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    await page.waitForLoadState("networkidle");
    const { scrollWidth, innerWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
    expect(scrollWidth, `horizontal overflow on ${path}`).toBeLessThanOrEqual(innerWidth + 1);
    expect(errors).toEqual([]);
  });
}
