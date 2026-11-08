import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const PASSWORD = "lily-demo-1234";

async function settled(page: Page) {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
}

async function login(page: Page, email: string, landing: RegExp) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL(landing);
}
const asAdmin = (page: Page) => login(page, "admin@lily.test", /\/admin$/);
const asEmployer = (page: Page) => login(page, "employer@lily.test", /\/employer$/);

async function expectClean(page: Page) {
  await settled(page);
  const result = await new AxeBuilder({ page }).analyze();
  expect(result.violations).toEqual([]);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

/** An employer pays to unlock someone with this phone, as a person would. */
async function employerPays(page: Page, skill: string, phone: string, done: string) {
  await asEmployer(page);
  await page.goto(`/employer/talent?skills=${skill}`);
  await page.getByRole("link", { name: /View profile/ }).first().click();
  await page.getByRole("button", { name: /Unlock for KES/ }).click();
  await page.getByLabel("M-Pesa phone number").fill(phone);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: /^Pay KES/ }).click();
  await expect(page.getByRole("heading", { name: done, exact: true })).toBeVisible({ timeout: 15_000 });
}

for (const [name, size] of [
  ["phone", { width: 360, height: 740 }],
  ["desktop", { width: 1280, height: 800 }],
] as const) {
  test.describe(name, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(size);
      await page.goto("/");
      await page.evaluate(() => window.localStorage.clear());
    });

    test("Payments is in the navigation, is not Soon, and the list, filters and review queue work", async ({ page }) => {
      await asAdmin(page);
      await page.getByRole("link", { name: "Payments", exact: true }).first().click();
      await expect(page).toHaveURL(/\/admin\/payments$/);
      await expect(page.getByRole("heading", { level: 1, name: "Payments" })).toBeVisible();
      await expect(page.getByText("Payments · Soon")).toHaveCount(0);
      await expect(page.getByRole("region", { name: "Needs review: 1" })).toBeVisible();
      await expect(page.getByText(/Resolving a payment is not available yet/)).toBeVisible();
      await expect(page.getByRole("article").first()).toBeVisible();
      await expectClean(page);

      // The queue: a reason, what we expected, what the provider reported.
      await page.getByRole("button", { name: "Show the payments to review" }).click();
      await expect(page).toHaveURL(/status=needs_review/);
      await expect(page.getByRole("article")).toHaveCount(1);
      const why = page.getByRole("region", { name: /Why this payment is held/ });
      await expect(why).toContainText("The receipt the provider sent was already used by another payment.");
      await expect(why).toContainText("We expected");
      await expect(why).toContainText("The provider reported");
      await expect(page.getByRole("main").getByRole("button", { name: /approve|refund|resolve/i })).toHaveCount(0);
      await expectClean(page);

      await page.getByRole("button", { name: "Failed" }).click();
      await expect(page.getByRole("article")).toHaveCount(1);
      await expect(page.getByRole("article")).toContainText("The phone did not have enough money.");
      await page.getByRole("button", { name: "Pending" }).click();
      await expect(page.getByText("No pending payments", { exact: true })).toBeVisible();
      await expectClean(page);
    });

    test("an unlock an employer makes shows here, and a phone ending in 9 lands in the review queue", async ({ page }) => {
      await employerPays(page, "excel", "0712 345 671", "Contact details");
      await employerPays(page, "sql", "0712 345 679", "Payment received, we are checking it");

      await asAdmin(page);
      await page.goto("/admin/payments");
      await expect(page.getByRole("region", { name: "Needs review: 2" })).toBeVisible();
      await page.getByRole("button", { name: /^Needs review/ }).first().click();
      await expect(page.getByRole("article")).toHaveCount(2);
      await expect(page.getByRole("article").first()).toContainText("*********679");
      await expect(page.getByRole("article").first()).toContainText("KES 50");
      await page.getByRole("button", { name: "Paid" }).click();
      await expect(page.getByRole("article").first()).toContainText("*********671");
      await expectClean(page);

      // The admin home counts them too.
      await page.goto("/admin");
      await expect(page.getByRole("link", { name: /Payments to review/ })).toContainText("2");
      await expectClean(page);
    });

    test("Summarise this employer: advisory, labelled AI, flags shown, and the Approve and Reject buttons are untouched", async ({ page }) => {
      await asAdmin(page);
      await page.goto("/admin/approvals");
      await page.getByRole("list", { name: /Waiting/ }).getByRole("button").first().click();
      const detail = page.getByRole("article");
      await expect(detail.getByRole("button", { name: "Approve…" })).toBeVisible();
      await expect(detail.getByRole("button", { name: "Reject…" })).toBeVisible();
      await expectClean(page);

      await detail.getByRole("button", { name: "Summarise this employer" }).click();
      await expect(detail.getByText(/Reading the company details/)).toBeVisible();
      await expect(detail.getByRole("heading", { name: "AI-written summary, advice only" })).toBeVisible({ timeout: 10_000 });
      await expect(detail.getByText("Flags", { exact: true })).toBeVisible();
      await expect(detail.getByText("Waiting", { exact: true })).toBeVisible();
      await expect(detail.getByRole("button", { name: "Approve…" })).toBeVisible();
      await expect(detail.getByRole("button", { name: "Reject…" })).toBeVisible();
      await expectClean(page);
    });

    test("with the helper switched off the summary says so and the decision is still possible", async ({ page }) => {
      await asAdmin(page);
      await page.goto("/admin/approvals");
      await page.getByRole("list", { name: /Waiting/ }).getByRole("button").first().click();
      const detail = page.getByRole("article");
      await detail.getByText("Demo controls (mock mode only)").click();
      await detail.getByLabel("Make every helper call…").selectOption("disabled");
      await detail.getByRole("button", { name: "Summarise this employer" }).click();
      await expect(detail.getByRole("alert")).toContainText("switched off at the moment");
      await expect(detail.getByRole("alert")).toContainText("You can still approve or reject this employer.");
      await expect(detail.getByRole("button", { name: "Approve…" })).toBeVisible();
      await expectClean(page);
    });
  });
}
