import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

test("the landing page is open to visitors and its buttons go to signup with the role chosen", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Find jobs.");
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
  await expect(page.getByRole("navigation", { name: "Account" }).getByRole("link", { name: "Get started" })).toHaveCount(0);
  await page.getByRole("link", { name: "Open app" }).click();
  await expect(page).toHaveURL(/\/seeker$/);
});

/** Scroll to the bottom in steps so every section has risen in, then let the last one settle. */
async function revealEverything(page: Page) {
  await page.evaluate(async () => {
    for (let y = 0; y <= document.body.scrollHeight; y += 300) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 40));
    }
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(800);
}

for (const [name, width, height] of [
  ["a phone", 360, 740],
  ["a desktop", 1440, 900],
] as const) {
  test(`the landing page passes an accessibility scan on ${name} with no sideways scroll`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "How it works" })).toBeAttached();
    await revealEverything(page);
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

test("the narrowest phone keeps the wordmark and both pills on one row with no sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  const row = await page.evaluate(() => {
    const top = (sel: string) => document.querySelector(sel)?.getBoundingClientRect();
    const logo = top('header a[aria-label="Apptitude home"]');
    const nav = top('header nav[aria-label="Account"]');
    return { logoTop: logo?.top, navTop: nav?.top, right: nav?.right, width: window.innerWidth, hidden: getComputedStyle(document.querySelector('nav[aria-label="Sections"]')!).display };
  });
  expect(row.hidden).toBe("none");
  expect(Math.abs((row.logoTop ?? 0) - (row.navTop ?? 99))).toBeLessThan(12);
  expect(row.right ?? 999).toBeLessThanOrEqual(row.width);
});

test("with reduced motion everything is visible at once and nothing animates", async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: "reduce", viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto("/");
  const state = await page.evaluate(() => ({
    running: document.getAnimations().length,
    hidden: [...document.querySelectorAll("[data-reveal]")].filter((el) => getComputedStyle(el).opacity !== "1").length,
  }));
  expect(state).toEqual({ running: 0, hidden: 0 });
  await context.close();
});

test("the hero photo is the largest paint, and the page does not shift (production build, phone width)", async ({ browser }, testInfo) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await page.addInitScript(() => {
    const w = window as unknown as { __lcp?: { el: string; src: string; t: number }; __cls: number };
    w.__cls = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as { element?: Element; url?: string; startTime: number }[]) {
        w.__lcp = { el: e.element?.tagName ?? "", src: e.url ?? "", t: e.startTime };
      }
    }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) {
        if (!e.hadRecentInput) w.__cls += e.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  await page.goto("/", { waitUntil: "load" });
  await page.waitForTimeout(3000);
  const m = await page.evaluate(() => {
    const w = window as unknown as { __lcp?: { el: string; src: string; t: number }; __cls: number };
    return { lcp: w.__lcp, cls: w.__cls };
  });
  testInfo.annotations.push({ type: "metrics", description: JSON.stringify(m) });
  console.log("LANDING_METRICS", JSON.stringify(m));
  expect(m.lcp?.el).toBe("IMG");
  expect(m.lcp?.src).toContain("landing-hero");
  expect(m.cls).toBeLessThan(0.001);
  await context.close();
});

test("the hero nav links are bare, draw a line on hover and keyboard focus, and the chip is gone", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, hasTouch: false });
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.getByText("Jobs and short courses across Kenya")).toHaveCount(0);
  const nav = page.getByRole("navigation", { name: "Sections" });
  expect(await nav.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
  const link = nav.getByRole("link", { name: "Courses" });
  const scale = () => link.evaluate((el) => getComputedStyle(el, "::after").transform);
  await page.waitForTimeout(1200);
  expect(await scale()).toBe("matrix(0, 0, 0, 1, 0, 0)");
  await link.hover();
  await page.waitForTimeout(300);
  expect(await scale()).toBe("matrix(1, 0, 0, 1, 0, 0)");
  await page.mouse.move(5, 5);
  await page.waitForTimeout(300);
  expect(await scale()).toBe("matrix(0, 0, 0, 1, 0, 0)");
  await page.keyboard.press("Tab");
  await nav.getByRole("link", { name: "How it works" }).focus();
  await page.keyboard.press("Tab");
  await page.waitForTimeout(300);
  expect(await nav.getByRole("link", { name: "For job seekers" }).evaluate((el) => getComputedStyle(el, "::after").transform)).toBe("matrix(1, 0, 0, 1, 0, 0)");
  await context.close();
});
