import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

async function logInAsSeeker(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill("seeker@lily.test");
  await page.getByLabel("Password", { exact: true }).fill("lily-demo-1234");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL(/\/seeker$/);
}

test("a seeker fills in the profile, saves it, reloads and sees it again", async ({ page }) => {
  await logInAsSeeker(page);
  await page.getByRole("link", { name: "Edit your profile" }).click();
  await expect(page).toHaveURL(/\/seeker\/profile$/);
  await expect(page.getByRole("heading", { name: "Your profile" })).toBeVisible();
  await expect(page.getByRole("meter")).toHaveAttribute("aria-valuenow", "0");

  await page.getByLabel("Headline").fill("Electrician with 5 years’ experience");
  await page.getByLabel("Summary").fill("I wire homes and small shops.");
  await page.getByLabel("Location").fill("Nairobi");
  await page.getByLabel("Expected monthly pay (KES)").fill("60000");
  await page.getByLabel("When can you start?").selectOption("1_month");

  await page.getByRole("button", { name: "Add a skill" }).click();
  await page.getByLabel("Skill", { exact: true }).fill("Wiring");
  await page.getByLabel("Years", { exact: true }).fill("5");

  await page.getByRole("button", { name: "Add a job" }).click();
  await page.getByLabel("Company").fill("Bright Ltd");
  await page.getByLabel("Job title").fill("Electrician");
  await page.getByLabel("Start date").first().fill("2020-01-01");

  await page.getByRole("button", { name: "Add education" }).click();
  await page.getByLabel("School", { exact: true }).fill("Kenya Polytechnic");
  await page.getByLabel("Qualification").fill("Diploma in Electrical Engineering");
  await page.getByLabel("Start date").last().fill("2015-01-01");

  // The new pages also pass an accessibility scan with every section filled in.
  const scan = await new AxeBuilder({ page }).analyze();
  expect(scan.violations).toEqual([]);

  await expect(page.getByText("You have unsaved changes.")).toBeVisible();
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Profile saved.")).toBeVisible();
  // Everything but the CV is filled in, which is worth 90.
  await expect(page.getByRole("meter")).toHaveAttribute("aria-valuenow", "90");
  await expect(page.getByText("Add your CV to raise this.")).toBeVisible();

  await page.reload();
  await expect(page.getByLabel("Headline")).toHaveValue("Electrician with 5 years’ experience");
  await expect(page.getByLabel("Skill", { exact: true })).toHaveValue("wiring");
  await expect(page.getByLabel("Company")).toHaveValue("Bright Ltd");
  await expect(page.getByLabel("School", { exact: true })).toHaveValue("Kenya Polytechnic");
  await expect(page.getByRole("meter")).toHaveAttribute("aria-valuenow", "90");
});

test("the verify, forgot and reset pages have no accessibility problems", async ({ page }) => {
  const clean = async () => {
    const scan = await new AxeBuilder({ page }).analyze();
    expect(scan.violations).toEqual([]);
  };

  for (const path of ["/verify-email", "/forgot-password", "/reset-password"]) {
    const response = await page.goto(path);
    expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
  }

  await page.goto("/verify-email?token=mock-1");
  await expect(page.getByRole("heading", { name: "Email verified" })).toBeVisible();
  await expect(page).toHaveURL(/\/verify-email$/); // the token is gone from the address
  await clean();

  await page.goto("/verify-email?token=nope");
  await expect(page.getByRole("heading", { name: "This link doesn’t work" })).toBeVisible();
  await clean();

  await page.goto("/forgot-password");
  await page.getByLabel("Email").fill("anyone@example.com");
  await page.getByRole("button", { name: "Send link" }).click();
  await expect(page.getByText("If that account exists, we sent a link to reset the password.")).toBeVisible();
  await clean();

  await page.goto("/reset-password?token=mock-seeker@lily.test");
  await expect(page.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
  await expect(page).toHaveURL(/\/reset-password$/);
  await clean();
});
