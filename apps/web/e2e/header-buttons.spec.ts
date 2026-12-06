import { devices, expect, test, type Page } from "@playwright/test";

async function login(page: Page, email: string, home: RegExp) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("lily-demo-1234");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL(home);
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
}

for (const width of [360, 1440]) {
  test.describe(`top bar buttons at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 } });

    test("both buttons are 48px round, have no badge without data, and open and close with the mouse and the keyboard", async ({ page }) => {
      await login(page, "seeker@lily.test", /\/seeker$/);
      for (const name of ["Messages", "Notifications"]) {
        const button = page.getByRole("button", { name, exact: true });
        const box = (await button.boundingBox())!;
        expect(Math.round(box.width)).toBe(48);
        expect(Math.round(box.height)).toBe(48);
        await expect(button.locator(".count-badge")).toHaveCount(0);
        await expect(button).toHaveAttribute("aria-expanded", "false");

        await button.click();
        await expect(button).toHaveAttribute("aria-expanded", "true");
        await expect(page.getByRole("dialog", { name })).toBeVisible();
        await button.click();
        await expect(button).toHaveAttribute("aria-expanded", "false");
        await expect(page.getByRole("dialog", { name })).toHaveCount(0);

        await button.focus();
        await page.keyboard.press("Enter");
        await expect(button).toHaveAttribute("aria-expanded", "true");
        await expect(page.getByRole("dialog", { name })).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(button).toHaveAttribute("aria-expanded", "false");
        await expect(button).toBeFocused();
      }
    });

    test("an open button takes the accent and its icon fills with it", async ({ page }) => {
      await login(page, "employer@lily.test", /\/employer$/);
      const bell = page.getByRole("button", { name: "Notifications", exact: true });
      const body = bell.locator(".hi-body");
      const before = await body.evaluate((el) => getComputedStyle(el).fill);
      await bell.click();
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
      const open = await body.evaluate((el) => getComputedStyle(el).fill);
      expect(open).toBe("rgb(0, 102, 204)");
      expect(before).not.toBe(open);
    });

    test("the admin has the bell only", async ({ page }) => {
      await login(page, "admin@lily.test", /\/admin$/);
      await expect(page.getByRole("button", { name: "Notifications", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Messages", exact: true })).toHaveCount(0);
    });

    test("an open panel stays inside the screen, no taller than 70dvh on phones", async ({ page }) => {
      await login(page, "seeker@lily.test", /\/seeker$/);
      await page.getByRole("button", { name: "Notifications", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Notifications" });
      const box = (await dialog.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);
      if (width < 1024) expect(box.height).toBeLessThanOrEqual(800 * 0.7 + 1);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  });
}

test("the bell swings on keyboard focus, and none of that motion runs with reduced motion", async ({ browser }) => {
  const motion = await browser.newContext({ ...devices["Desktop Chrome"], viewport: { width: 1440, height: 800 } });
  const page = await motion.newPage();
  await login(page, "seeker@lily.test", /\/seeker$/);
  await page.getByRole("button", { name: "Messages", exact: true }).focus();
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
  await page.evaluate(() => {
    (window as unknown as { __swing: string[] }).__swing = [];
    document.addEventListener("animationstart", (e) => (window as unknown as { __swing: string[] }).__swing.push(e.animationName));
  });
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Notifications", exact: true })).toBeFocused();
  // The animation starts on the next frame, after focus, so wait for it instead of reading once.
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __swing: string[] }).__swing))
    .toContain("hb-swing");
  await motion.close();

  const reduced = await browser.newContext({ ...devices["Desktop Chrome"], viewport: { width: 1440, height: 800 }, reducedMotion: "reduce" });
  const calm = await reduced.newPage();
  await login(calm, "seeker@lily.test", /\/seeker$/);
  await calm.getByRole("button", { name: "Messages", exact: true }).focus();
  await calm.evaluate(() => {
    (window as unknown as { __swing: string[] }).__swing = [];
    document.addEventListener("animationstart", (e) => (window as unknown as { __swing: string[] }).__swing.push(e.animationName));
  });
  await calm.getByRole("button", { name: "Notifications", exact: true }).hover();
  await calm.keyboard.press("Tab");
  const calmNames = await calm.evaluate(() => (window as unknown as { __swing: string[] }).__swing);
  expect(calmNames).not.toContain("hb-swing");
  expect(calmNames).not.toContain("hb-dot");
  await reduced.close();
});
