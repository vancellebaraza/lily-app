import { expect, test, type Page } from "@playwright/test";

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill("seeker@lily.test");
  await page.getByLabel("Password", { exact: true }).fill("lily-demo-1234");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL(/\/seeker$/);
}

test("a page fades in, the header stays put, and focus lands on the new heading", async ({ page }) => {
  await signIn(page);
  const headerBox = await page.locator("header").boundingBox();
  const started = Date.now();
  await page.getByRole("link", { name: "Edit your profile" }).click();
  await expect(page).toHaveURL(/\/seeker\/profile$/);
  const urlChangedAfter = Date.now() - started;
  const heading = page.getByRole("heading", { level: 1, name: "Your profile" });
  await expect(heading).toBeFocused();
  expect(await page.locator("header").boundingBox()).toEqual(headerBox);
  console.log("NAV_DELAY_MS", urlChangedAfter);
  await page.waitForTimeout(350);
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test("rapid back and forth never leaves a page half visible or blocks a click", async ({ page }) => {
  await signIn(page);
  await page.getByRole("link", { name: "Edit your profile" }).click();
  await expect(page).toHaveURL(/\/seeker\/profile$/);
  for (let i = 0; i < 6; i += 1) {
    await page.evaluate(() => history.back());
    await page.waitForTimeout(40);
    await page.evaluate(() => history.forward());
    await page.waitForTimeout(40);
  }
  await page.waitForTimeout(600);
  const state = await page.evaluate(() => {
    const wrapper = document.querySelector("main .page-enter");
    return { opacity: wrapper ? getComputedStyle(wrapper).opacity : null, transform: wrapper ? getComputedStyle(wrapper).transform : null, running: document.getAnimations().length, pages: document.querySelectorAll("main .page-enter").length };
  });
  expect(state).toEqual({ opacity: "1", transform: "none", running: 0, pages: 1 });
  // Nothing covers the page: a click goes through at once, even right after a navigation.
  await page.goto("/seeker");
  await page.getByRole("link", { name: "Edit your profile" }).click({ timeout: 2000 });
  await expect(page).toHaveURL(/\/seeker\/profile$/);
});

test("with reduced motion the new page appears with no animation", async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  await signIn(page);
  await page.getByRole("link", { name: "Edit your profile" }).click();
  await expect(page).toHaveURL(/\/seeker\/profile$/);
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  await context.close();
});
