import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("the landing page is open to visitors and its buttons go to signup with the role chosen", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Find Jobs.");
  await expect(page.getByRole("link", { name: "Log in" }).first()).toBeVisible();

  await page.getByRole("link", { name: "Hire talent" }).click();
  await expect(page).toHaveURL(/\/signup\?role=employer$/);
  await expect(page.getByRole("radio", { name: "Employer" })).toBeChecked();

  await page.goto("/");
  await page.getByRole("link", { name: "Find a job" }).click();
  await expect(page).toHaveURL(/\/signup\?role=seeker$/);
  await expect(page.getByRole("radio", { name: "Job seeker" })).toBeChecked();
});

test("someone signed in sees Open app and is taken to their own home", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("seeker@lily.test");
  await page.getByLabel("Password", { exact: true }).fill("lily-demo-1234");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL(/\/seeker$/);

  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Account" }).getByRole("link", { name: "Sign up" })).toHaveCount(0);
  await page.getByRole("link", { name: "Open app" }).click();
  await expect(page).toHaveURL(/\/seeker$/);
});

for (const [name, width, height] of [
  ["a phone", 360, 740],
  ["a desktop", 1440, 900],
] as const) {
  test(`the landing page passes an accessibility scan on ${name} with no sideways scroll`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "How it works" })).toBeVisible();
    const result = await new AxeBuilder({ page }).analyze();
    expect(result.violations).toEqual([]);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

test("every link and button on the landing page is at least 44px", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  const small = await page.evaluate(() =>
    [...document.querySelectorAll("a, button")]
      .filter((el) => !el.closest(".sr-only") && getComputedStyle(el).position !== "fixed")
      .map((el) => ({ text: el.textContent?.trim(), rect: el.getBoundingClientRect() }))
      .filter(({ rect }) => rect.width > 0 && (rect.height < 43.5 || rect.width < 43.5))
      .map(({ text, rect }) => `${text} ${Math.round(rect.width)}x${Math.round(rect.height)}`),
  );
  expect(small).toEqual([]);
});
