import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const PASSWORD = "lily-demo-1234";

async function settled(page: Page) {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity || (a as CSSAnimation).animationName === "ai-bar"));
}

async function axe(page: Page) {
  await settled(page);
  const result = await new AxeBuilder({ page }).analyze();
  expect(result.violations).toEqual([]);
}

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

async function loginSeeker(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill("seeker@lily.test");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL(/\/seeker$/);
}

async function uploadCv(page: Page) {
  await page.goto("/seeker/profile");
  await expect(page.getByRole("heading", { name: "Your profile" })).toBeVisible({ timeout: 15_000 });
  await page.locator("input[type=file]").setInputFiles({ name: "My CV.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(3000, 1) });
  await expect(page.getByRole("group", { name: "Your CV" }).getByText("My CV.pdf")).toBeVisible();
  // The score rises once the upload is saved, so the next page sees the CV.
  await expect(page.getByRole("meter")).toHaveAttribute("aria-valuenow", "10");
}

async function agree(page: Page) {
  await page.goto("/seeker/cv-helper");
  await expect(page.getByRole("heading", { name: "Before you use the CV helper" })).toBeVisible({ timeout: 15_000 });
  await axe(page);
  await noSidewaysScroll(page);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Agree and continue" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "CV helper" })).toBeVisible();
}

for (const [name, size] of [
  ["phone", { width: 360, height: 740 }],
  ["desktop", { width: 1280, height: 800 }],
] as const) {
  test.describe(name, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(size);
      await loginSeeker(page);
    });

    test("consent first, then the three entries", async ({ page }) => {
      await page.goto("/seeker/cv-helper");
      await expect(page.getByRole("heading", { name: "Before you use the CV helper" })).toBeVisible({ timeout: 15_000 });
      // Nothing else is reachable before agreeing.
      await expect(page.getByRole("link", { name: /Write my CV/ })).toHaveCount(0);
      await expect(page.getByRole("checkbox")).not.toBeChecked();
      await page.getByRole("button", { name: "Agree and continue" }).click();
      await expect(page.getByText(/Tick the box if you agree/)).toBeVisible();
      await axe(page);
      await page.getByRole("checkbox").check();
      await page.getByRole("button", { name: "Agree and continue" }).click();
      await expect(page.getByRole("link", { name: /Review my CV/ })).toBeVisible();
      await expect(page.getByRole("link", { name: /Improve my CV/ })).toBeVisible();
      await expect(page.getByRole("link", { name: /Write my CV/ })).toBeVisible();
      await axe(page);
      await noSidewaysScroll(page);
      // It stays agreed after a reload.
      await page.reload();
      await expect(page.getByRole("link", { name: /Write my CV/ })).toBeVisible();
    });

    test("review: calm waiting screen, then suggestions", async ({ page }) => {
      await uploadCv(page);
      await agree(page);
      await page.getByRole("link", { name: /Review my CV/ }).click();
      await page.getByRole("button", { name: "Review my CV" }).click();
      await expect(page.getByRole("heading", { name: "Reviewing your CV" })).toBeVisible();
      await axe(page);
      await noSidewaysScroll(page);
      await expect(page.getByText(/\d+ suggestions?/)).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText("High priority").first()).toBeVisible();
      await axe(page);
      await noSidewaysScroll(page);
    });

    test("write: result with highlighted gaps, apply blocked, then filled and applied", async ({ page }) => {
      await agree(page);
      await page.getByRole("link", { name: /Write my CV/ }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Write my CV" })).toBeVisible();
      await axe(page);
      await noSidewaysScroll(page);
      await page.getByLabel("Your jobs").fill("Tailor");
      await page.getByLabel("Skills (optional)").fill("sewing");
      await page.getByRole("button", { name: "Write my CV" }).click();
      await expect(page.getByRole("heading", { name: "Writing your CV" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Your CV, ready to check" })).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText("Check every detail before you use it.").first()).toBeVisible();
      await expect(page.getByRole("heading", { name: /places need your detail/ })).toBeVisible();
      await axe(page);
      await noSidewaysScroll(page);

      // The button is aria-disabled (still reachable by keyboard and screen reader), so force the press.
      await expect(page.getByRole("button", { name: "Apply to my profile" })).toHaveAttribute("aria-disabled", "true");
      await page.getByRole("button", { name: "Apply to my profile" }).click({ force: true });
      await expect(page.getByRole("heading", { name: "Replace these on your profile?" })).toHaveCount(0);

      await page.getByRole("textbox", { name: "Summary" }).fill("A tailor who makes school uniforms.");
      await page.getByRole("textbox", { name: "Company" }).fill("Kamau Tailors");
      await page.getByRole("textbox", { name: "What you did" }).fill("Made school uniforms");
      await page.getByLabel("Started").fill("2020-02-01");
      await page.getByLabel("Years").first().fill("4");
      await expect(page.getByRole("heading", { name: /need your detail/ })).toHaveCount(0);
      await axe(page);
      await page.getByRole("button", { name: "Apply to my profile" }).click();
      await expect(page.getByRole("heading", { name: "Replace these on your profile?" })).toBeVisible();
      await axe(page);
      await page.getByRole("button", { name: "Yes, apply" }).click();
      await expect(page.getByRole("heading", { name: "Your profile now has this CV" })).toBeVisible();
      await noSidewaysScroll(page);

      await page.getByRole("link", { name: "View my profile" }).click();
      await expect(page.getByRole("heading", { name: "Your profile" })).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole("textbox", { name: "Summary" })).toHaveValue("A tailor who makes school uniforms.");
    });

    test("a phone number in the text is refused in a friendly way", async ({ page }) => {
      await agree(page);
      await page.getByRole("link", { name: /Write my CV/ }).click();
      await page.getByLabel("Your jobs").fill("Cashier at Naivas, 2021 to 2024, served customers");
      await page.getByLabel("Skills (optional)").fill("sewing, cash handling");
      await page.getByRole("button", { name: "Write my CV" }).click();
      await expect(page.getByRole("heading", { name: "Your CV, ready to check" })).toBeVisible({ timeout: 15_000 });
      await page.getByRole("textbox", { name: "Summary" }).fill("Call me on 0712 345 678");
      await page.getByLabel("Years").nth(0).fill("2");
      await page.getByLabel("Years").nth(1).fill("3");
      await page.getByRole("button", { name: "Apply to my profile" }).click();
      await page.getByRole("button", { name: "Yes, apply" }).click();
      await expect(page.getByRole("alert").filter({ hasText: "can’t hold phone numbers" })).toBeVisible();
      await expect(page.getByText("This looks like it contains a phone number. Please remove it.")).toBeVisible();
      await axe(page);
      await noSidewaysScroll(page);
    });

    for (const [mode, title] of [
      ["limit", "You have used this month’s turns"],
      ["disabled", "The CV helper isn’t available right now"],
      ["error", "That didn’t work this time"],
      ["busy", "One at a time"],
    ] as const) {
      test(`demo control: ${mode}`, async ({ page }) => {
        await uploadCv(page);
        await agree(page);
        await page.locator("details summary", { hasText: "Demo controls" }).click();
        await page.getByLabel("Make every helper call…").selectOption(mode);
        if (mode === "disabled") {
          await page.reload();
          await expect(page.getByRole("heading", { name: title })).toBeVisible({ timeout: 15_000 });
        } else {
          await page.getByRole("link", { name: /Review my CV/ }).click();
          await page.getByRole("button", { name: "Review my CV" }).click();
          await expect(page.getByRole("alert").filter({ hasText: title })).toBeVisible({ timeout: 15_000 });
        }
        await axe(page);
        await noSidewaysScroll(page);
      });
    }
  });
}
