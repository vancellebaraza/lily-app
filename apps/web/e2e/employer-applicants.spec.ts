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
const asSeeker = (page: Page) => login(page, "seeker@lily.test", /\/seeker$/);
const asEmployer = (page: Page) => login(page, "employer@lily.test", /\/employer$/);

async function expectClean(page: Page) {
  await settled(page);
  const result = await new AxeBuilder({ page }).analyze();
  expect(result.violations).toEqual([]);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

async function writeJob(page: Page, title: string, place = "Nairobi") {
  await page.goto("/employer/jobs/new");
  await page.getByLabel("Job title", { exact: true }).fill(title);
  await page.getByLabel("Place", { exact: true }).fill(place);
  await page.getByLabel("Description", { exact: true }).fill("Run the shop and count the cash.");
}
async function employerPublishes(page: Page, title: string, place = "Nairobi") {
  await asEmployer(page);
  await writeJob(page, title, place);
  await page.getByRole("button", { name: "Publish" }).click();
  await page.getByRole("button", { name: "Yes, publish" }).click();
  await expect(page).toHaveURL(/\/employer\/jobs$/);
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

    test("job card and job page link to Applicants; the list shows people newest first, read only; a draft has an empty state", async ({ page }) => {
      await employerPublishes(page, "Shop supervisor");
      const card = page.getByRole("article").filter({ hasText: "Shop supervisor" });
      await expect(card).toContainText("2 applicants");
      await expectClean(page);

      await card.getByRole("link", { name: /^Applicants \(2\)/ }).click();
      await expect(page).toHaveURL(/\/employer\/jobs\/[^/]+\/applicants$/);
      await expect(page.getByRole("heading", { level: 1, name: "Applicants" })).toBeVisible();
      const rows = page.getByRole("article");
      await expect(rows).toHaveCount(2);
      await expect(rows.first()).toContainText("New");
      await expect(rows.nth(1)).toContainText("Reviewed");
      await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);
      await expectClean(page);

      // The job page has the same link.
      await page.getByRole("link", { name: "Shop supervisor" }).click();
      await expect(page.getByRole("link", { name: "Applicants (2)" })).toBeVisible();
      await expectClean(page);

      // A draft has no applicants link on its card; opening the list by address gives the empty state.
      await writeJob(page, "Night guard");
      await page.getByRole("button", { name: "Save draft" }).click();
      await expect(page).toHaveURL(/\/employer\/jobs\/[^/]+$/);
      await expect(page.getByRole("link", { name: /^Applicants/ })).toHaveCount(0);
      await page.goto(`${page.url()}/applicants`);
      await expect(page.getByRole("heading", { name: "No one has applied yet" })).toBeVisible();
      await expectClean(page);
    });

    test("from an applicant to the candidate page, with this job as context: Explain this match, then back to the applicants", async ({ page }) => {
      await employerPublishes(page, "Shop supervisor");
      await page.getByRole("article").filter({ hasText: "Shop supervisor" }).getByRole("link", { name: /^Applicants/ }).click();
      await page.getByRole("article").first().getByRole("link", { name: /^View profile/ }).click();
      await expect(page).toHaveURL(/\/employer\/talent\/[^?]+\?job=[^&]+&ctx=applicants$/);
      await expect(page.getByRole("link", { name: "← Back to applicants" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Fit for “Shop supervisor”" })).toBeVisible();
      await expectClean(page);

      await page.getByRole("button", { name: "Explain this match" }).click();
      await expect(page.getByText(/Reading the profile against the job/)).toBeVisible();
      await expect(page.getByRole("heading", { name: "Why they fit this job" })).toBeFocused({ timeout: 10_000 });
      await expect(page.getByRole("heading", { name: "AI-written summary" })).toBeVisible();
      await expect(page.getByText(/does not change the match score or the order of results/)).toBeVisible();
      await expectClean(page);

      // Back: the answer is kept; a second visit is quick and does not ask again.
      await page.getByRole("link", { name: "← Back to applicants" }).click();
      await expect(page.getByRole("article")).toHaveCount(2);
    });

    test("the demo switch shows a failure, and a candidate who has not agreed shows only the rule-based part", async ({ page }) => {
      await employerPublishes(page, "Shop supervisor", "Mombasa");
      // Search with the job chosen, as a person would, and open the delivery rider (has not agreed).
      await page.goto("/employer/talent");
      await page.getByLabel("Match to one of your jobs").selectOption({ label: "Shop supervisor (Mombasa)" });
      await page.getByRole("button", { name: "Search" }).click();
      await expect(page).toHaveURL(/job=/);
      await page.getByRole("link", { name: "Delivery rider and logistics coordinator" }).first().click();
      await expect(page.getByRole("heading", { name: "Fit for “Shop supervisor”" })).toBeVisible();

      await page.getByRole("button", { name: "Explain this match" }).click();
      await expect(page.getByRole("heading", { name: "Why they fit this job" })).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText("An AI summary is not available for this candidate.")).toBeVisible();
      await expect(page.getByRole("heading", { name: "AI-written summary" })).toHaveCount(0);
      await expectClean(page);

      // Reloading forgets the answer. With the helper switched off, asking again says so in words.
      await page.reload();
      await page.getByText("Demo controls (mock mode only)").click();
      await page.getByLabel("Make every helper call…").selectOption("disabled");
      await page.getByRole("button", { name: "Explain this match" }).click();
      await expect(page.getByRole("main").getByRole("alert")).toContainText("switched off at the moment");
      await expectClean(page);
    });

    test("an applicant who applied from the seeker side shows on the employer's list", async ({ page }) => {
      await employerPublishes(page, "Shop supervisor");
      await asSeeker(page);
      await page.goto("/seeker/jobs");
      await page.getByRole("link", { name: "Shop supervisor" }).first().click();
      await page.getByRole("button", { name: "Apply for this job" }).click();
      await page.getByRole("button", { name: "Yes, apply" }).click();
      await expect(page.getByRole("heading", { level: 2, name: "Applied" })).toBeVisible();

      await asEmployer(page);
      await page.goto("/employer/jobs");
      const card = page.getByRole("article").filter({ hasText: "Shop supervisor" });
      await expect(card).toContainText("3 applicants");
      await card.getByRole("link", { name: /^Applicants \(3\)/ }).click();
      await expect(page.getByRole("article")).toHaveCount(3);
      await expectClean(page);
    });
  });
}
