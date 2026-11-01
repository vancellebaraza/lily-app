import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("a job seeker signs up, lands on their home page and logs out", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Create an account" }).click();
  await expect(page).toHaveURL(/\/signup$/);
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();

  const accessibility = await new AxeBuilder({ page }).analyze();
  expect(accessibility.violations).toEqual([]);

  await page.getByLabel("I’m looking for work").check();
  await page.getByLabel("Full name").fill("Wanjiru Kamau");
  await page.getByLabel("Email").fill(`wanjiru-${Date.now()}@example.com`);
  await page.getByLabel("Phone number").fill("0712 345 678");
  await page.getByLabel("Password").fill("a-long-password");
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page).toHaveURL(/\/seeker$/);
  await expect(page.getByRole("heading", { name: "Hello, Wanjiru Kamau" })).toBeVisible();

  // The session survives a reload because it is read back through /me.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Hello, Wanjiru Kamau" })).toBeVisible();

  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login$/);

  // Signed out, a protected page sends you back to log in.
  await page.goto("/seeker");
  await expect(page).toHaveURL(/\/login$/);
});
