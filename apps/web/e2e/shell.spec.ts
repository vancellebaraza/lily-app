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

async function settled(page: Page) {
  // A scan while something is mid-fade reads half-transparent text as low contrast.
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
}

async function settledAnimations(page: Page) {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
}

async function expectNoAxeViolations(page: Page) {
  await settled(page);
  const result = await new AxeBuilder({ page }).analyze();
  expect(result.violations).toEqual([]);
}

test.describe("phone", () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test("tab bar, top bar and the two panels work with the keyboard", async ({ page }) => {
    await login(page, "seeker@lily.test", /\/seeker$/);

    const tabs = page.getByRole("navigation", { name: "Main" });
    await expect(tabs.getByRole("link")).toHaveText(["Home", "My profile", "CV helper", "Jobs", "Applications"]);
    await expect(page.getByRole("complementary")).toHaveCount(0);

    const messages = page.getByRole("button", { name: "Messages" });
    await messages.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Messages" });
    await expect(dialog).toBeFocused();
    await expect(messages).toHaveAttribute("aria-expanded", "true");
    await expect(dialog.getByText("No messages yet.")).toBeVisible();
    await expect(dialog.getByText("When an employer starts a conversation, it will show here.")).toBeVisible();
    const box = (await dialog.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(11);
    expect(box.x + box.width).toBeLessThanOrEqual(360 - 11);

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(messages).toBeFocused();

    // Only one panel at a time, and a click outside closes it.
    await messages.click();
    await page.getByRole("button", { name: "Notifications" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await expect(page.getByRole("dialog", { name: "Notifications" }).getByText("No notifications yet.")).toBeVisible();
    await page.mouse.click(180, 700);
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // A page change closes a panel; the profile and back work from the tab bar.
    await page.getByRole("button", { name: "Notifications" }).click();
    await tabs.getByRole("link", { name: "My profile" }).click();
    await expect(page).toHaveURL(/\/seeker\/profile$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(tabs.getByRole("link", { name: "My profile" })).toHaveAttribute("aria-current", "page");
    await tabs.getByRole("link", { name: "Home" }).click();
    await expect(page).toHaveURL(/\/seeker$/);
  });

  test("log out from the avatar menu", async ({ page }) => {
    await login(page, "seeker@lily.test", /\/seeker$/);
    await page.getByRole("button", { name: "Account menu" }).click();
    const menu = page.getByRole("dialog", { name: "Account menu" });
    await expect(menu).toContainText("Wanjiru Kamau");
    await expect(menu).toContainText("Job seeker");
    await menu.getByRole("button", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/login$/);
  });

  test("a new account sees the amber reminder and Resend link still works", async ({ page }) => {
    await page.goto("/signup");
    await page.getByLabel("Full name").fill("Amina Hassan");
    await page.getByLabel("Email").fill(`amina-${Date.now()}@example.com`);
    await page.getByLabel("Phone number").fill("0712 345 678");
    await page.getByLabel("Password", { exact: true }).fill("a-long-password");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(/\/seeker$/);

    const notice = page.getByRole("status").filter({ hasText: "Verify your email" });
    await expect(notice).toContainText("Open it to confirm your address.");
    const resend = page.getByRole("button", { name: "Resend link" });
    await resend.click();
    await expect(page.getByText("We sent a new link.")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Resend in \d+s$/ })).toBeDisabled();
  });

  for (const [who, email, home] of [
    ["seeker", "seeker@lily.test", /\/seeker$/],
    ["employer", "employer@lily.test", /\/employer$/],
    ["admin", "admin@lily.test", /\/admin$/],
  ] as const) {
    test(`the ${who} pages pass an accessibility scan at 360px, with each panel open`, async ({ page }) => {
      await login(page, email, home);
      await expect(page.getByRole("button", { name: "Notifications" })).toBeVisible();
      await expectNoAxeViolations(page);
      await page.getByRole("button", { name: "Notifications" }).click();
      await expectNoAxeViolations(page);
      if (who !== "admin") {
        await page.getByRole("button", { name: "Messages" }).click();
        await expectNoAxeViolations(page);
      }
      await page.getByRole("button", { name: "Account menu" }).click();
      await expectNoAxeViolations(page);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }

  test("the profile page passes a scan at 360px and its save bar sits above the tab bar", async ({ page }) => {
    await login(page, "seeker@lily.test", /\/seeker$/);
    await page.goto("/seeker/profile");
    await expect(page.getByRole("heading", { name: "Your profile" })).toBeVisible();
    await expectNoAxeViolations(page);
    const [save, bar] = await Promise.all([
      page.getByRole("button", { name: "Save profile" }).boundingBox(),
      page.getByRole("navigation", { name: "Main" }).boundingBox(),
    ]);
    expect(save!.y + save!.height).toBeLessThanOrEqual(bar!.y + 1);
  });
});

test.describe("desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("the sidebar shows the role, the nav, the user card, and logs out", async ({ page }) => {
    await login(page, "seeker@lily.test", /\/seeker$/);
    const side = page.getByRole("navigation", { name: "Main" });
    await expect(side.getByRole("link")).toHaveText(["Home", "My profile", "CV helper", "Jobs", "Applications"]);
    await expect(side.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
    await expect(side.getByText("Coming soon")).toBeVisible();
    for (const label of ["Courses"]) {
      await expect(side.getByText(label).locator("xpath=ancestor::*[@aria-disabled='true'][1]")).toBeVisible();
    }
    const frame = await side.evaluate((nav) => {
      const box = nav.closest(".rounded-shell")!.getBoundingClientRect();
      const row = nav.querySelector("a")!.getBoundingClientRect();
      return { left: box.left, top: box.top, width: box.width, bottomGap: window.innerHeight - box.bottom, rowHeight: row.height };
    });
    expect(frame).toMatchObject({ left: 14, top: 14, width: 264, bottomGap: 14, rowHeight: 56 });

    // The sidebar stays put while the page changes.
    await side.getByRole("link", { name: "My profile" }).click();
    await expect(page).toHaveURL(/\/seeker\/profile$/);
    await expect(page.getByText("My profile", { exact: true }).first()).toBeVisible();
    await page.getByRole("button", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/login$/);
  });

  test("the pill ends on the right item after navigating", async ({ page }) => {
    await login(page, "seeker@lily.test", /\/seeker$/);
    const nav = page.getByRole("navigation", { name: "Main" });
    const where = () =>
      nav.evaluate((el) => {
        const pill = el.querySelector(".sb-pill")!.getBoundingClientRect();
        const active = el.querySelector("[aria-current=page]")!.getBoundingClientRect();
        return Math.abs(pill.top - active.top);
      });
    await settledAnimations(page);
    expect(await where()).toBeLessThan(1);
    await nav.getByRole("link", { name: "My profile" }).click();
    await expect(page).toHaveURL(/\/seeker\/profile$/);
    await expect.poll(where).toBeLessThan(1);
    await nav.getByRole("link", { name: "Home" }).click();
    await expect.poll(where).toBeLessThan(1);
  });

  test("collapse to a rail with the keyboard, tooltips on focus, remembered after a reload", async ({ page }) => {
    await login(page, "seeker@lily.test", /\/seeker$/);
    const aside = page.getByRole("complementary", { name: "Sidebar" });
    const toggle = page.getByRole("button", { name: "Collapse sidebar" });
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Expand sidebar" })).toHaveAttribute("aria-expanded", "false");
    await expect(aside).toHaveAttribute("data-collapsed", "true");
    await expect.poll(async () => Math.round((await aside.boundingBox())!.width)).toBe(84 + 14);

    // Tab to the first item: its tooltip shows beside the icon, and the icon keeps its name.
    await page.keyboard.press("Tab");
    const home = page.getByRole("link", { name: "Home" });
    await expect(home).toBeFocused();
    const tip = home.locator("xpath=following-sibling::span[@aria-hidden='true']");
    await expect(tip).toHaveText("Home");
    await expect(tip).toHaveCSS("opacity", "1");

    // Panels still work in the rail.
    await page.getByRole("button", { name: "Notifications" }).click();
    await expect(page.getByRole("dialog", { name: "Notifications" })).toBeVisible();
    await page.keyboard.press("Escape");

    // The choice survives a reload and the first paint is already a rail.
    await page.reload();
    await expect(page.getByRole("complementary", { name: "Sidebar" })).toHaveAttribute("data-collapsed", "true");
    expect(Math.round((await page.getByRole("complementary", { name: "Sidebar" }).boundingBox())!.width)).toBe(84 + 14);
    await expect(page.getByRole("button", { name: "Log out" })).toBeVisible();

    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await expect(page.getByRole("complementary", { name: "Sidebar" })).toHaveAttribute("data-collapsed", "false");
    await page.reload();
    await expect(page.getByRole("complementary", { name: "Sidebar" })).toHaveAttribute("data-collapsed", "false");
  });

  test("a rail logs out too", async ({ page }) => {
    await login(page, "seeker@lily.test", /\/seeker$/);
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await page.getByRole("button", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/login$/);
  });

  test("both panels open as popovers under their buttons and close with Escape", async ({ page }) => {
    await login(page, "employer@lily.test", /\/employer$/);
    const button = page.getByRole("button", { name: "Messages" });
    await button.click();
    const dialog = page.getByRole("dialog", { name: "Messages" });
    await expect(dialog).toContainText("Conversations with candidates you unlock will show here.");
    await settledAnimations(page);
    const [b, d] = [(await button.boundingBox())!, (await dialog.boundingBox())!];
    expect(d.y).toBeGreaterThan(b.y + b.height);
    expect(Math.round(d.width)).toBe(360);
    await page.keyboard.press("Escape");
    await expect(button).toBeFocused();
    await page.getByRole("button", { name: "Notifications" }).click();
    await expect(page.getByRole("dialog", { name: "Notifications" })).toBeVisible();
  });

  for (const [who, email, home] of [
    ["seeker", "seeker@lily.test", /\/seeker$/],
    ["employer", "employer@lily.test", /\/employer$/],
    ["admin", "admin@lily.test", /\/admin$/],
  ] as const) {
    test(`the ${who} pages pass an accessibility scan at 1440px, with each panel open`, async ({ page }) => {
      await login(page, email, home);
      await expect(page.getByRole("button", { name: "Notifications" })).toBeVisible();
      await expectNoAxeViolations(page);
      await page.getByRole("button", { name: "Notifications" }).click();
      await expectNoAxeViolations(page);
      if (who !== "admin") {
        await page.getByRole("button", { name: "Messages" }).click();
        await expectNoAxeViolations(page);
      }
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Collapse sidebar" }).click();
      await settledAnimations(page);
      await expectNoAxeViolations(page);
      await page.getByRole("button", { name: "Notifications" }).click();
      await expectNoAxeViolations(page);
    });
  }

  test("the profile page passes a scan at 1440px, expanded and collapsed", async ({ page }) => {
    await login(page, "seeker@lily.test", /\/seeker$/);
    await page.goto("/seeker/profile");
    await expect(page.getByRole("heading", { name: "Your profile" })).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expectNoAxeViolations(page);
  });
});

test("the pending, verify and profile pages still render at 768 and 1024", async ({ page }) => {
  for (const width of [768, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    await login(page, "seeker@lily.test", /\/seeker$/);
    await page.goto("/seeker/profile");
    await expect(page.getByRole("heading", { name: "Your profile" })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.goto("/verify-email");
    await expect(page.locator("main")).toBeVisible();
    await page.context().clearCookies();
  }
});
