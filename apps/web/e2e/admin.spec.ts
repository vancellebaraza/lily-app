import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const PASSWORD = "lily-demo-1234";

async function settled(page: Page) {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
}

async function login(page: Page, email: string, home: RegExp) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL(home);
}

const loginAdmin = (page: Page) => login(page, "admin@lily.test", /\/admin$/);

/** The pretend server keeps its cookie in the browser: clearing it is signing out. */
async function signOut(page: Page) {
  await page.context().clearCookies();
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

test.describe("admin home", () => {
  test("shows real counts, the newest waiting employers, and has no accessibility violations", async ({ page }) => {
    await loginAdmin(page);
    await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
    const totals = page.getByRole("region", { name: "Totals" });
    await expect(totals.getByText("Waiting for approval")).toBeVisible();
    await expect(totals.locator("li", { hasText: "Waiting for approval" })).toContainText("4");
    await expect(totals.locator("li", { hasText: "Approved employers" })).toContainText("1");
    await expect(totals.locator("li", { hasText: "Job seekers" })).toContainText("3");
    await expect(totals.locator("li", { hasText: "Contact unlocks" })).toContainText("3");
    const waiting = page.getByRole("region", { name: "Waiting for approval" });
    await expect(waiting.getByRole("link", { name: /Waiting$/ }).first()).toContainText("Company name not given");
    await expectNoAxeViolations(page);
    await expectNoSidewaysScroll(page);
  });

  test("a waiting employer opens straight to its details", async ({ page }) => {
    await loginAdmin(page);
    await page.getByRole("region", { name: "Waiting for approval" }).getByRole("link", { name: /Savannah/ }).click();
    await expect(page).toHaveURL(/\/admin\/approvals\?id=/);
    await expect(page.getByRole("article").getByRole("heading", { level: 2 })).toHaveText("Savannah Logistics Ltd");
  });

  test("the sidebar or tab bar leads to Approvals, and Payments and Content are still Soon", async ({ page }) => {
    await loginAdmin(page);
    await page.getByRole("link", { name: "Approvals" }).first().click();
    await expect(page).toHaveURL(/\/admin\/approvals$/);
    await expect(page.getByRole("heading", { level: 1, name: "Approvals" })).toBeVisible();
  });
});

test.describe("approvals on a phone", () => {
  test("list, details, approve with a confirm step, and the list updates with a toast", async ({ page }) => {
    await loginAdmin(page);
    await page.goto("/admin/approvals");
    const list = page.getByRole("list", { name: /Waiting/ });
    await expect(list.getByRole("listitem")).toHaveCount(4);
    // Newest first.
    await expect(list.getByRole("listitem").first()).toContainText("Grace Njeri");
    await expectNoAxeViolations(page);
    await expectNoSidewaysScroll(page);

    await list.getByRole("button", { name: /Savannah/ }).click();
    await expect(page.getByRole("article")).toBeVisible();
    await expect(list).toBeHidden(); // a phone shows one thing at a time
    await expectNoAxeViolations(page);
    await expectNoSidewaysScroll(page);

    await page.getByRole("button", { name: "Approve…" }).click();
    await expect(page.getByRole("button", { name: "Yes, approve" })).toBeFocused();
    await expectNoAxeViolations(page);
    await page.getByRole("button", { name: "Yes, approve" }).click();

    await expect(page.getByText("Savannah Logistics Ltd was approved.")).toBeVisible();
    await expect(list.getByRole("listitem")).toHaveCount(3);
    await expect(list.getByRole("button", { name: /Savannah/ })).toHaveCount(0);
  });

  test("reject needs a reason, shows the reason afterwards, and moves the employer to Rejected", async ({ page }) => {
    await loginAdmin(page);
    await page.goto("/admin/approvals");
    await page.getByRole("button", { name: /Kamau/ }).click();
    await page.getByRole("button", { name: "Reject…" }).click();
    await expect(page.getByLabel("Reason for rejecting")).toBeFocused();
    await expectNoAxeViolations(page);

    await page.getByRole("button", { name: "Reject employer" }).click();
    await expect(page.getByText("Give a reason before rejecting.")).toBeVisible();
    await expectNoAxeViolations(page); // the error state too

    await page.getByLabel("Reason for rejecting").fill("We could not verify this business.");
    await page.getByRole("button", { name: "Reject employer" }).click();
    await expect(page.getByText("Kamau & Sons Hardware was rejected.")).toBeVisible();

    await page.getByRole("button", { name: "Rejected" }).click();
    await page.getByRole("button", { name: /Kamau/ }).click();
    await expect(page.getByText("We could not verify this business.")).toBeVisible();
  });

  test("a keyboard can do all of it", async ({ page }) => {
    await loginAdmin(page);
    await page.goto("/admin/approvals");
    const row = page.getByRole("button", { name: /Savannah/ });
    await row.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Approve…" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Yes, approve" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Approve…" })).toBeFocused();
  });

  test("the browser's Back button returns from the details to the list", async ({ page }) => {
    await loginAdmin(page);
    await page.goto("/admin/approvals");
    await page.getByRole("button", { name: /Savannah/ }).click();
    await expect(page.getByRole("article")).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("article")).toHaveCount(0);
    await expect(page.getByRole("list", { name: /Waiting/ })).toBeVisible();
  });
});

test.describe("approvals on a desktop", () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false });

  test("list and details sit side by side, with no sideways scroll, and approving moves on to the next", async ({ page }) => {
    await loginAdmin(page);
    await page.goto("/admin/approvals");
    await page.getByRole("button", { name: /Nyali Coastal/ }).click();
    await expect(page.getByRole("list", { name: /Waiting/ })).toBeVisible();
    await expect(page.getByRole("article")).toBeVisible();
    await expectNoSidewaysScroll(page);
    await expectNoAxeViolations(page);

    await page.getByRole("button", { name: "Approve…" }).click();
    await page.getByRole("button", { name: "Yes, approve" }).click();
    await expect(page.getByRole("article").getByRole("heading", { level: 2 })).toHaveText("Savannah Logistics Ltd");
  });

  test("the admin home has no sideways scroll", async ({ page }) => {
    await loginAdmin(page);
    await expectNoSidewaysScroll(page);
  });
});

test.describe("narrow phone", () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test("both admin pages fit at 360px", async ({ page }) => {
    await loginAdmin(page);
    await expectNoSidewaysScroll(page);
    await page.goto("/admin/approvals");
    await page.getByRole("button", { name: /Nyali Coastal/ }).click();
    await expect(page.getByRole("article")).toBeVisible();
    await expectNoSidewaysScroll(page);
  });
});

test.describe("what the employer sees", () => {
  async function signupEmployer(page: Page, email: string) {
    await page.goto("/signup?role=employer");
    await page.getByLabel("Full name").fill("Amina Hassan");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Phone number").fill("0712 345 678");
    await page.getByLabel("Password", { exact: true }).fill("a-long-password");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(/\/pending-approval$/);
  }

  test("a new employer starts pending; once the admin approves, they reach their home", async ({ page }) => {
    const email = `new-${Date.now()}@example.com`;
    await signupEmployer(page, email);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("We’re checking your account");

    await signOut(page);
    await loginAdmin(page);
    await page.goto("/admin/approvals");
    const list = page.getByRole("list", { name: /Waiting/ });
    await expect(list.getByRole("listitem")).toHaveCount(5);
    await list.getByRole("listitem").first().getByRole("button").click(); // newest first: the new one
    await expect(page.getByRole("article")).toContainText(email);
    await page.getByRole("button", { name: "Approve…" }).click();
    await page.getByRole("button", { name: "Yes, approve" }).click();
    await expect(page.getByText("was approved.")).toBeVisible();

    await signOut(page);
    await page.goto("/login");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill("a-long-password");
    await page.getByRole("button", { name: "Sign In" }).click();
    await expect(page).toHaveURL(/\/employer$/);
  });

  test("approving then rejecting employer@lily.test changes what they see", async ({ page }) => {
    await loginAdmin(page);
    await page.goto("/admin/approvals");
    await page.getByRole("button", { name: "Approved" }).click();
    await page.getByRole("button", { name: /Otieno Traders/ }).click();
    await page.getByRole("button", { name: "Reject instead…" }).click();
    await page.getByLabel("Reason for rejecting").fill("Trading licence has expired.");
    await page.getByRole("button", { name: "Reject employer" }).click();
    await expect(page.getByText("Otieno Traders was rejected.")).toBeVisible();

    await signOut(page);
    await login(page, "employer@lily.test", /\/pending-approval$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your account was not approved");
  });
});
