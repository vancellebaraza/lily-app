import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const PASSWORD = "lily-demo-1234";

async function login(page: Page, email: string, home: RegExp) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL(home);
}

async function signupEmployer(page: Page) {
  await page.goto("/signup?role=employer");
  await page.getByLabel("Full name").fill("Amina Hassan");
  await page.getByLabel("Email").fill(`amina-${Date.now()}-${Math.round(Math.random() * 1e6)}@example.com`);
  await page.getByLabel("Phone number").fill("0712 345 678");
  await page.getByLabel("Password", { exact: true }).fill("a-long-password");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/pending-approval$/);
}

async function settled(page: Page) {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
}

async function expectNoAxeViolations(page: Page) {
  await settled(page);
  const result = await new AxeBuilder({ page }).analyze();
  expect(result.violations).toEqual([]);
}

/** The pretend server keeps accounts in localStorage; mark the signed-in one as rejected, as an admin would. */
async function rejectCurrentEmployer(page: Page) {
  await page.evaluate(() => {
    const users = JSON.parse(window.localStorage.getItem("lily_mock_users") ?? "[]") as { approval_status: string | null; role: string }[];
    window.localStorage.setItem(
      "lily_mock_users",
      JSON.stringify(users.map((u) => (u.role === "employer" && u.approval_status === "pending" ? { ...u, approval_status: "rejected" } : u))),
    );
  });
  await page.reload();
}

test.describe("company profile (desktop)", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("the demo employer fills the company profile, the progress updates, and a reload keeps it", async ({ page }) => {
    await login(page, "employer@lily.test", /\/employer$/);
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link")).toHaveText(["Home", "Company profile", "Jobs", "Find talent"]);
    await nav.getByRole("link", { name: "Company profile" }).click();
    await expect(page).toHaveURL(/\/employer\/company$/);
    await expect(page.getByRole("heading", { level: 1, name: "Company profile" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Company profile" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByLabel("Company name")).toHaveValue("Otieno Traders");
    await expect(page.getByText("1 of 6 filled in")).toBeVisible();

    await page.getByLabel("Industry").fill("Retail");
    await page.getByLabel("Company size").fill("11-50");
    await page.getByLabel("Location").fill("Nairobi");
    await page.getByLabel("Website").fill("https://otieno.example.com");
    await page.getByLabel("About the company", { exact: true }).fill("We sell hardware across Nairobi.");
    await page.getByRole("button", { name: "Save company profile" }).click();
    await expect(page.getByText("Company profile saved.")).toBeVisible();
    await expect(page.getByText("6 of 6 filled in")).toBeVisible();
    await expect(page.getByText("Your company profile is complete.")).toBeVisible();

    await page.reload();
    await expect(page.getByLabel("Industry")).toHaveValue("Retail");
    await expect(page.getByLabel("Website")).toHaveValue("https://otieno.example.com");
    await expect(page.getByText("6 of 6 filled in")).toBeVisible();
  });

  test("a bad website shows an error under the field and nothing is saved", async ({ page }) => {
    await login(page, "employer@lily.test", /\/employer$/);
    await page.goto("/employer/company");
    await page.getByLabel("Website").fill("otieno.example.com");
    await page.getByRole("button", { name: "Save company profile" }).click();
    await expect(page.getByText("Enter a valid web address starting with http:// or https://.")).toBeVisible();
    await expect(page.getByText("Company profile saved.")).toHaveCount(0);
  });

  test("a leave-page warning shows while there are unsaved changes", async ({ page }) => {
    await login(page, "employer@lily.test", /\/employer$/);
    await page.goto("/employer/company");
    await page.getByLabel("Industry").fill("Retail");
    let message = "";
    page.once("dialog", async (dialog) => {
      message = dialog.message();
      await dialog.dismiss();
    });
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Home" }).click();
    await expect.poll(() => message).toContain("changes that are not saved");
    await expect(page).toHaveURL(/\/employer\/company$/);
  });

  test("the company page passes an accessibility scan at 1440px, expanded and collapsed sidebar", async ({ page }) => {
    await login(page, "employer@lily.test", /\/employer$/);
    await page.goto("/employer/company");
    await expect(page.getByRole("heading", { level: 1, name: "Company profile" })).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expectNoAxeViolations(page);
  });
});

test.describe("company profile (phone)", () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test("a newly signed-up employer sees the pending page and can open and save the company profile", async ({ page }) => {
    await signupEmployer(page);
    const tabs = page.getByRole("navigation", { name: "Main" });
    await expect(tabs.getByRole("link")).toHaveText(["Home", "Company profile", "Jobs", "Find talent"]);
    await tabs.getByRole("link", { name: "Company profile" }).click();
    await expect(page).toHaveURL(/\/employer\/company$/);
    await expect(page.getByLabel("Company name")).toHaveValue("");
    await expect(page.getByText("0 of 6 filled in")).toBeVisible();

    await page.getByLabel("Company name").fill("Hassan Logistics");
    // Inputs are 16px or more, so a phone does not zoom in on focus.
    expect(await page.getByLabel("Company name").evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
    await page.getByRole("button", { name: "Save company profile" }).click();
    await expect(page.getByText("Company profile saved.")).toBeVisible();
    await expect(page.getByText("1 of 6 filled in")).toBeVisible();

    // The employer home is still for approved employers: it goes back to the waiting screen.
    await page.goto("/employer");
    await expect(page).toHaveURL(/\/pending-approval$/);
  });

  test("the save bar sits above the tab bar, and the page passes a scan at 360px", async ({ page }) => {
    await login(page, "employer@lily.test", /\/employer$/);
    await page.goto("/employer/company");
    await expect(page.getByRole("heading", { level: 1, name: "Company profile" })).toBeVisible();
    await expectNoAxeViolations(page);
    const [save, bar] = await Promise.all([
      page.getByRole("button", { name: "Save company profile" }).boundingBox(),
      page.getByRole("navigation", { name: "Main" }).boundingBox(),
    ]);
    expect(save!.y + save!.height).toBeLessThanOrEqual(bar!.y + 1);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("a very long name, emoji and non-Latin text stay inside the page", async ({ page }) => {
    await login(page, "employer@lily.test", /\/employer$/);
    await page.goto("/employer/company");
    await page.getByLabel("Company name").fill(`李小龍 🚚 ${"W".repeat(180)}`);
    await page.getByLabel("About the company", { exact: true }).fill("😀 مؤسسة ".repeat(200));
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.getByRole("button", { name: "Save company profile" }).click();
    await expect(page.getByText("Company profile saved.")).toBeVisible();
  });

  test("a rejected employer cannot open the company profile and sees the existing message", async ({ page }) => {
    await signupEmployer(page);
    await rejectCurrentEmployer(page);
    await expect(page).toHaveURL(/\/pending-approval$/);
    await expect(page.getByRole("heading", { name: "Your account was not approved" })).toBeVisible();
    await page.goto("/employer/company");
    await expect(page).toHaveURL(/\/pending-approval$/);
    await expect(page.getByText("We couldn’t approve this employer account. Please contact Apptitude support if you think this is a mistake.")).toBeVisible();
  });
});
