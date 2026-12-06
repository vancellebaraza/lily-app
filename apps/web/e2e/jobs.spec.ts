import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const PASSWORD = "lily-demo-1234";

async function settled(page: Page) {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
}

async function login(page: Page, email = "employer@lily.test", landing: RegExp = /\/employer$/) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL(landing);
}

/** `wait: false` is for the AI wait screen, whose bar is meant to keep moving. */
async function expectClean(page: Page, wait = true) {
  if (wait) await settled(page);
  const result = await new AxeBuilder({ page }).analyze();
  expect(result.violations).toEqual([]);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

async function draftWithAi(page: Page, extra = "") {
  await page.getByRole("button", { name: "Draft with AI" }).click();
  await page.getByLabel("Job", { exact: true }).fill("Shop supervisor");
  await page.getByLabel("What will they do?").fill(`Open and close the shop\nCount the cash each evening${extra}`);
  await page.getByLabel("Must-haves (optional)").fill("customer service, cash handling");
}

async function fillAndSave(page: Page, title: string, publish = false) {
  await page.goto("/employer/jobs/new");
  await page.getByLabel("Job title", { exact: true }).fill(title);
  await page.getByLabel("Place", { exact: true }).fill("Nairobi");
  await page.getByLabel("Description", { exact: true }).fill("Run the shop and count the cash.");
  if (publish) {
    await page.getByRole("button", { name: "Publish" }).click();
    await page.getByRole("button", { name: "Yes, publish" }).click();
    await expect(page).toHaveURL(/\/employer\/jobs$/);
  } else {
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByText("Draft saved.")).toBeVisible();
  }
}

for (const [name, size] of [
  ["phone", { width: 360, height: 740 }],
  ["desktop", { width: 1280, height: 800 }],
] as const) {
  test.describe(name, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(size);
      await login(page);
    });

    test("the home card and the sidebar item are real, and the list starts empty with a first-job prompt", async ({ page }) => {
      await expect(page.getByRole("region", { name: "Your jobs" }).getByText("Soon", { exact: true })).toHaveCount(0);
      await page.getByRole("region", { name: "Your jobs" }).getByRole("link", { name: "Post your first job" }).click();
      await expect(page).toHaveURL(/\/employer\/jobs\/new$/);
      await page.goto("/employer/jobs");
      await expect(page.getByRole("heading", { level: 1, name: "Your jobs" })).toBeVisible();
      await expect(page.getByText("Post your first job")).toBeVisible();
      await expectClean(page);
    });

    test("new job form: validation message, axe, no sideways scroll", async ({ page }) => {
      await page.goto("/employer/jobs/new");
      await expect(page.getByRole("heading", { level: 1, name: "New job" })).toBeVisible();
      await expectClean(page);
      await page.getByRole("button", { name: "Save draft" }).click();
      await expect(page.getByText("Enter a job title.")).toBeVisible();
      await expectClean(page);
    });

    test("Draft with AI: notes, the wait, the filled form with highlighted gaps, and Publish on hold", async ({ page }) => {
      await page.goto("/employer/jobs/new");
      await draftWithAi(page);
      await expectClean(page);
      await page.getByRole("button", { name: "Write the draft" }).click();
      await expect(page.getByRole("heading", { name: "Drafting your job" })).toBeVisible();
      await expectClean(page, false);
      await expect(page.getByText(/Draft filled in below/)).toBeVisible({ timeout: 15_000 });
      await expect(page.getByLabel("Job title", { exact: true })).toHaveValue("Shop supervisor");
      await expect(page.getByLabel("Most you can pay a month (KES)")).toHaveValue("");
      await expect(page.getByRole("heading", { name: "2 places need your detail" })).toBeVisible();
      await expectClean(page);
      // Publish stays on hold (aria-disabled, so it is still pressable), and focus goes to the first gap.
      await page.getByRole("button", { name: "Publish" }).click({ force: true });
      await expect(page.getByLabel("Description", { exact: true })).toBeFocused();
      await expect(page.getByRole("group", { name: "Publish this job?" })).toHaveCount(0);
      await expectClean(page);
    });

    test("filling the gaps lifts the hold; Publish asks first; the job shows as published", async ({ page }) => {
      await page.goto("/employer/jobs/new");
      await draftWithAi(page);
      await page.getByRole("button", { name: "Write the draft" }).click();
      await expect(page.getByText(/Draft filled in below/)).toBeVisible({ timeout: 15_000 });
      await page.getByLabel("Place", { exact: true }).fill("Nairobi");
      const description = page.getByLabel("Description", { exact: true });
      await description.fill((await description.inputValue()).replace("[add detail]", "8am to 5pm"));
      await expect(page.getByRole("heading", { name: /need your detail/ })).toHaveCount(0);
      await page.getByRole("button", { name: "Publish" }).click();
      await expect(page.getByRole("group", { name: "Publish this job?" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Yes, publish" })).toBeFocused();
      await expectClean(page);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("group", { name: "Publish this job?" })).toHaveCount(0);
      await page.getByRole("button", { name: "Publish" }).click();
      await page.getByRole("button", { name: "Yes, publish" }).click();
      await expect(page).toHaveURL(/\/employer\/jobs$/);
      const card = page.getByRole("article").first();
      await expect(card.getByText("Published")).toBeVisible();
      await expectClean(page);
    });

    test("AI failure states: a plain message, axe clean, and the form still works", async ({ page }) => {
      await page.goto("/employer/jobs/new");
      for (const [phrase, text] of [
        ["[demo:limit]", "You have used this month’s drafts"],
        ["[demo:disabled]", "Drafting with AI isn’t available right now"],
        ["[demo:unavailable]", "The helper is busy"],
        ["[demo:error]", "That didn’t work this time"],
      ] as const) {
        if (phrase === "[demo:limit]") await draftWithAi(page, ` ${phrase}`);
        else await page.getByLabel("What will they do?").fill(`Open the shop ${phrase}`);
        await page.getByRole("button", { name: "Write the draft" }).click();
        await expect(page.getByRole("alert").filter({ hasText: text })).toBeVisible({ timeout: 15_000 });
        if (phrase === "[demo:limit]") await expectClean(page);
      }
      await expect(page.getByLabel("Job title", { exact: true })).toBeEnabled();
    });

    test("the list: status words, quick actions, publish and close with a confirm step, axe on each", async ({ page }) => {
      await fillAndSave(page, "Cashier");
      await fillAndSave(page, "Supervisor", true);
      await page.goto("/employer/jobs");
      await expect(page.getByRole("article")).toHaveCount(2);
      await expect(page.getByRole("article").filter({ hasText: "Cashier" }).getByText("Draft")).toBeVisible();
      await expect(page.getByRole("article").filter({ hasText: "Supervisor" }).getByText("Published")).toBeVisible();
      await expectClean(page);
      await page.getByRole("button", { name: "Publish Cashier" }).click();
      await expect(page.getByRole("group", { name: "Publish Cashier?" })).toBeVisible();
      await expectClean(page);
      await page.getByRole("button", { name: "Yes, publish" }).click();
      await expect(page.getByRole("button", { name: "Close Cashier" })).toBeVisible();
      await page.getByRole("button", { name: "Close Supervisor" }).click();
      await expect(page.getByRole("group", { name: "Close Supervisor?" })).toBeVisible();
      await expectClean(page);
      await page.getByRole("button", { name: "Yes, close it" }).click();
      await expect(page.getByRole("article").filter({ hasText: "Supervisor" }).getByText("Closed")).toBeVisible();
      await expectClean(page);
    });

    test("a closed job opens read only; a missing job says so", async ({ page }) => {
      await fillAndSave(page, "Supervisor", true);
      await page.getByRole("button", { name: "Close Supervisor" }).click();
      await page.getByRole("button", { name: "Yes, close it" }).click();
      await page.getByRole("link", { name: /View/ }).click();
      await expect(page.getByText(/This job is closed, so it can’t be changed/)).toBeVisible();
      await expect(page.getByLabel("Job title", { exact: true })).toBeDisabled();
      await expectClean(page);
      await page.goto("/employer/jobs/00000000-0000-4000-9000-000000000000");
      await expect(page.getByText("We couldn’t find this job")).toBeVisible();
      await expectClean(page);
    });

    test("a published job can be edited and saved; the job picker in Find talent lists it and matches the search", async ({ page }) => {
      await page.goto("/employer/jobs/new");
      await page.getByLabel("Job title", { exact: true }).fill("Bookkeeper");
      await page.getByLabel("Description", { exact: true }).fill("Keep the books.");
      await page.getByRole("button", { name: "Add a skill" }).click();
      await page.getByLabel("Skill 1", { exact: true }).fill("excel");
      await page.getByRole("button", { name: "Publish" }).click();
      await page.getByRole("button", { name: "Yes, publish" }).click();
      await expect(page).toHaveURL(/\/employer\/jobs$/);

      await page.goto("/employer/talent");
      const picker = page.getByLabel("Match to one of your jobs");
      await expect(picker).toBeEnabled();
      await expectClean(page);
      await picker.selectOption({ label: "Bookkeeper" });
      await page.getByRole("button", { name: "Search", exact: true }).click();
      await expect(page).toHaveURL(/job=/);
      await expect(page.getByText("Matched to")).toContainText("Bookkeeper");
      await expect(page.getByRole("article").first()).toContainText(/Has the skill you asked for: excel/);
      await expectClean(page);
      // No job chosen still works as it did.
      await page.goto("/employer/talent");
      await expect(page.getByRole("article").first()).toBeVisible();
    });
  });
}

test("pending and rejected employers still go to the waiting screen", async ({ page }) => {
  for (const [email, path] of [
    ["peter@kamau-hardware.lily.test", "/employer/jobs"],
    ["peter@kamau-hardware.lily.test", "/employer/jobs/new"],
    ["hassan@dukawalla.lily.test", "/employer/jobs"],
  ] as const) {
    await page.context().clearCookies();
    await login(page, email, /\/pending-approval$/);
    await page.goto(path);
    await expect(page).toHaveURL(/\/pending-approval$/);
  }
});
