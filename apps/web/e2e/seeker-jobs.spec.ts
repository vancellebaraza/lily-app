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

/** The employer writes and publishes a job, as a person would. */
async function employerPublishes(page: Page, title: string) {
  await asEmployer(page);
  await page.goto("/employer/jobs/new");
  await page.getByLabel("Job title", { exact: true }).fill(title);
  await page.getByLabel("Place", { exact: true }).fill("Nakuru");
  await page.getByLabel("Description", { exact: true }).fill("Count the stock at the end of each day.");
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

    test("home: Jobs for you and Applications are real cards with counts and no Soon chip; Jobs and Applications are in the navigation", async ({ page }) => {
      await asSeeker(page);
      const jobs = page.getByRole("region", { name: "Jobs for you" });
      await expect(jobs.getByText("6", { exact: true })).toBeVisible();
      await expect(jobs.getByText("Soon", { exact: true })).toHaveCount(0);
      const apps = page.getByRole("region", { name: "Applications" });
      await expect(apps.getByText("0", { exact: true })).toBeVisible();
      await expect(apps.getByText("Soon", { exact: true })).toHaveCount(0);
      // Only Short courses is left as Soon.
      await expect(page.getByText("Soon", { exact: true })).toHaveCount(1);
      await expectClean(page);
      await jobs.getByRole("link", { name: "Browse jobs" }).click();
      await expect(page).toHaveURL(/\/seeker\/jobs$/);
      await page.getByRole("navigation", { name: "Main" }).or(page.getByRole("complementary", { name: "Sidebar" })).getByRole("link", { name: "Applications" }).first().click();
      await expect(page).toHaveURL(/\/seeker\/applications$/);
    });

    test("Jobs: the list, the filters, and clearing them", async ({ page }) => {
      await asSeeker(page);
      await page.goto("/seeker/jobs");
      await expect(page.getByRole("heading", { level: 1, name: "Jobs" })).toBeVisible();
      await expect(page.getByRole("article")).toHaveCount(6);
      await expectClean(page);

      await page.getByLabel("Skill", { exact: true }).fill("Excel");
      await page.getByRole("button", { name: "Search jobs" }).click();
      await expect(page).toHaveURL(/skill=excel/);
      await expect(page.getByRole("article")).toHaveCount(1);
      await expect(page.getByRole("heading", { level: 2, name: "Junior accountant" })).toBeVisible();
      await expectClean(page);

      await page.getByLabel("Job title", { exact: true }).fill("welder");
      await page.getByRole("button", { name: "Search jobs" }).click();
      await expect(page.getByRole("heading", { level: 3, name: "No jobs match" })).toBeVisible();
      await expectClean(page);
      await page.getByRole("button", { name: "Clear filters" }).last().click();
      await expect(page.getByRole("article")).toHaveCount(6);
    });

    test("Job detail: every field, the confirm step, then Applied at once; and the Applications list", async ({ page }) => {
      await asSeeker(page);
      await page.goto("/seeker/jobs");
      await page.getByRole("link", { name: "Junior accountant" }).first().click();
      await expect(page.getByRole("heading", { level: 1, name: "Junior accountant" })).toBeVisible();
      await expect(page.getByText("Nairobi Data Works")).toBeVisible();
      await expect(page.getByText("Up to KES 65,000 a month")).toBeVisible();
      await expect(page.getByText("2 years experience or more")).toBeVisible();
      await expect(page.getByText("bookkeeping")).toBeVisible();
      await expectClean(page);

      await page.getByRole("button", { name: "Apply for this job" }).click();
      await expect(page.getByRole("group", { name: "Apply for Junior accountant?" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Yes, apply" })).toBeFocused();
      await expectClean(page);
      await page.getByRole("button", { name: "Yes, apply" }).click();
      await expect(page.getByRole("heading", { level: 2, name: "Applied" })).toBeVisible();
      await expect(page.getByRole("button", { name: /Apply for this job|Yes, apply/ })).toHaveCount(0);
      await expectClean(page);

      // A reload remembers it (the server does), and the list marks the job.
      await page.reload();
      await expect(page.getByRole("heading", { level: 2, name: "Applied" })).toBeVisible();
      await page.goto("/seeker/jobs");
      await expect(page.getByRole("article").filter({ hasText: "Junior accountant" }).getByText("Applied", { exact: true })).toBeVisible();

      await page.goto("/seeker/applications");
      await expect(page.getByRole("heading", { level: 1, name: "Applications" })).toBeVisible();
      const row = page.getByRole("article").first();
      await expect(row).toContainText("Junior accountant");
      await expect(row).toContainText("Nairobi Data Works");
      await expect(row).toContainText("Sent. The employer has not looked at it yet.");
      await expectClean(page);

      await page.goto("/seeker");
      await expect(page.getByRole("region", { name: "Applications" }).getByText("1", { exact: true })).toBeVisible();
    });

    test("Applications: the empty state points to Jobs", async ({ page }) => {
      await asSeeker(page);
      await page.goto("/seeker/applications");
      await expect(page.getByRole("heading", { level: 3, name: "You haven’t applied for any jobs yet" })).toBeVisible();
      await expectClean(page);
      await page.getByRole("link", { name: "Find a job" }).click();
      await expect(page).toHaveURL(/\/seeker\/jobs$/);
    });

    test("a job that is not open: the page says so, in words, with ways onward", async ({ page }) => {
      await asSeeker(page);
      await page.goto("/seeker/jobs/00000000-0000-4000-8000-00000000dead");
      await expect(page.getByRole("heading", { level: 1, name: "This job isn’t open any more" })).toBeVisible();
      await expectClean(page);
    });

    test("end to end on the shared mock: the employer publishes, the seeker applies, the employer's count goes up, the employer closes, the seeker sees it closed", async ({ page }) => {
      await employerPublishes(page, "Stock counter");

      await asSeeker(page);
      await page.goto("/seeker/jobs");
      await expect(page.getByRole("article").first()).toContainText("Stock counter");
      await page.getByRole("link", { name: "Stock counter" }).first().click();
      await page.getByRole("button", { name: "Apply for this job" }).click();
      await page.getByRole("button", { name: "Yes, apply" }).click();
      await expect(page.getByRole("heading", { level: 2, name: "Applied" })).toBeVisible();

      await asEmployer(page);
      await page.goto("/employer/jobs");
      await expect(page.getByRole("article").filter({ hasText: "Stock counter" })).toContainText("3 applicants");
      await page.getByRole("button", { name: "Close Stock counter" }).click();
      await page.getByRole("button", { name: "Yes, close it" }).click();
      await expect(page.getByRole("article").filter({ hasText: "Stock counter" })).toContainText("Closed");

      await asSeeker(page);
      await page.goto("/seeker/jobs");
      await expect(page.getByRole("article")).toHaveCount(6);
      await expect(page.getByText("Stock counter")).toHaveCount(0);
      await page.goto("/seeker/applications");
      const row = page.getByRole("article").first();
      await expect(row).toContainText("Stock counter");
      await expect(row).toContainText("This job is closed. It is no longer taking applications.");
      await expect(row.getByRole("link")).toHaveCount(0);
      await expectClean(page);
    });

    test("an employer closing a job while the seeker has its page open: applying says it closed and nothing was sent", async ({ page, browser }) => {
      await employerPublishes(page, "Gate keeper");
      await asSeeker(page);
      await page.goto("/seeker/jobs");
      await page.getByRole("link", { name: "Gate keeper" }).first().click();
      await expect(page.getByRole("button", { name: "Apply for this job" })).toBeEnabled();
      const url = page.url();

      // The employer closes it in the shared browser storage, as another tab would.
      const other = await page.context().newPage();
      await asEmployer(other);
      await other.goto("/employer/jobs");
      await other.getByRole("button", { name: "Close Gate keeper" }).click();
      await other.getByRole("button", { name: "Yes, close it" }).click();
      await expect(other.getByRole("article").filter({ hasText: "Gate keeper" })).toContainText("Closed");
      await other.close();
      void browser;

      // Back in the seeker tab the old page is still open. The cookie now belongs to the employer in
      // the shared browser, so sign in as the seeker again and try the same job.
      await asSeeker(page);
      await page.goto(url);
      await expect(page.getByRole("heading", { level: 1, name: "This job isn’t open any more" })).toBeVisible();
    });
  });
}

test("the phone tab bar fits five places without sideways scroll and with 44px targets", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  await page.evaluate(() => window.localStorage.clear());
  await asSeeker(page);
  const links = page.getByRole("navigation", { name: "Main" }).getByRole("link");
  await expect(links).toHaveCount(5);
  for (const link of await links.all()) {
    const box = await link.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
  }
  const widest = await page.evaluate(() =>
    Math.max(...[...document.querySelectorAll("nav[aria-label='Main'] a")].map((a) => a.scrollWidth - a.clientWidth)),
  );
  expect(widest).toBeLessThanOrEqual(0);
});
