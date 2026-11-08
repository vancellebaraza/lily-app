import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const PASSWORD = "lily-demo-1234";

async function settled(page: Page) {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
}

async function loginEmployer(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill("employer@lily.test");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL(/\/employer$/);
}

async function expectNoAxeViolations(page: Page) {
  await settled(page);
  const result = await new AxeBuilder({ page }).analyze();
  expect(result.violations).toEqual([]);
}

async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

for (const [name, size] of [
  ["phone", { width: 360, height: 740 }],
  ["desktop", { width: 1280, height: 800 }],
] as const) {
  test.describe(name, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(size);
      await loginEmployer(page);
    });

    test("Find talent: ranked results, no accessibility violations, no sideways scroll", async ({ page }) => {
      await page.goto("/employer/talent");
      await expect(page.getByRole("heading", { level: 1, name: "Find talent" })).toBeVisible();
      await expect(page.getByRole("article").first()).toBeVisible();
      expect(await page.getByRole("article").count()).toBeGreaterThan(5);
      await expectNoAxeViolations(page);
      await expectNoSidewaysScroll(page);
    });

    test("searching by skill ranks and explains in plain words", async ({ page }) => {
      await page.goto("/employer/talent");
      await page.getByRole("textbox", { name: "Skills" }).fill("python");
      await page.getByRole("textbox", { name: "Skills" }).press("Enter");
      await page.getByRole("button", { name: "Search", exact: true }).click();
      await expect(page).toHaveURL(/skills=python/);
      const first = page.getByRole("article").first();
      await expect(first).toContainText(/Has the skill you asked for: python/);
      await expect(page.getByRole("status").filter({ hasText: "candidates shown" })).toBeVisible();
      await expectNoSidewaysScroll(page);
    });

    test("the candidate page hides contact details, then a payment unlocks them", async ({ page }) => {
      await page.goto("/employer/talent?skills=excel");
      await page.getByRole("link", { name: /View profile/ }).first().click();
      await expect(page.getByRole("heading", { name: "Contact details are locked" })).toBeVisible();
      expect(await page.locator("body").innerText()).not.toMatch(/@mail\.lily\.test/);
      await expectNoAxeViolations(page);
      await expectNoSidewaysScroll(page);

      await page.getByRole("button", { name: /Unlock for KES/ }).click();
      await page.getByLabel("M-Pesa phone number").fill("0712 345 671");
      await page.getByRole("button", { name: "Continue" }).click();
      await expect(page.getByRole("heading", { name: "Confirm the payment" })).toBeVisible();
      await expectNoAxeViolations(page);
      await page.getByRole("button", { name: /^Pay KES/ }).click();
      await expect(page.getByRole("heading", { name: "Check your phone" })).toBeVisible();
      await expectNoAxeViolations(page);

      await expect(page.getByRole("heading", { name: "Contact details" })).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole("link", { name: /@mail\.lily\.test/ })).toBeVisible();
      await expectNoAxeViolations(page);
      await expectNoSidewaysScroll(page);

      // It stays unlocked after a reload.
      await page.reload();
      await expect(page.getByRole("link", { name: /@mail\.lily\.test/ })).toBeVisible();
    });

    test("a failed payment says why and can be tried again", async ({ page }) => {
      await page.goto("/employer/talent?skills=python");
      await page.getByRole("link", { name: /View profile/ }).first().click();
      await page.getByRole("button", { name: /Unlock for KES/ }).click();
      await page.getByLabel("M-Pesa phone number").fill("0712 345 670");
      await page.getByRole("button", { name: "Continue" }).click();
      await page.getByRole("button", { name: /^Pay KES/ }).click();
      await expect(page.getByRole("heading", { name: "The payment didn’t go through" })).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText("The request was cancelled on the phone.")).toBeVisible();
      await expectNoAxeViolations(page);
      await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    });

    test("a payment under review says 'checking it', not unlocked", async ({ page }) => {
      await page.goto("/employer/talent?skills=sql");
      await page.getByRole("link", { name: /View profile/ }).first().click();
      await page.getByRole("button", { name: /Unlock for KES/ }).click();
      await page.getByLabel("M-Pesa phone number").fill("0712 345 679");
      await page.getByRole("button", { name: "Continue" }).click();
      await page.getByRole("button", { name: /^Pay KES/ }).click();
      await expect(page.getByRole("heading", { name: "Payment received, we are checking it" })).toBeVisible({ timeout: 15_000 });
      await expectNoAxeViolations(page);
      await expect(page.getByRole("heading", { name: "Contact details" })).toHaveCount(0);
    });
  });
}

test("a waiting employer cannot open Find talent", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("peter@kamau-hardware.lily.test");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign In" }).click();
  await page.goto("/employer/talent");
  await expect(page).toHaveURL(/pending-approval/);
});
