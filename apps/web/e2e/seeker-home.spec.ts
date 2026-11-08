import { expect, test, type Page } from "@playwright/test";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill("seeker@lily.test");
  await page.getByLabel("Password", { exact: true }).fill("lily-demo-1234");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL(/\/seeker$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Wanjiru");
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
}

test("the home shows the welcome card, the profile, the CV, real Jobs and Applications cards, and one Soon card", async ({ page }) => {
  await login(page);
  await expect(page.getByRole("region", { name: "Your profile" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Your CV" })).toBeVisible();
  for (const title of ["Jobs for you", "Applications"]) {
    await expect(page.getByRole("region", { name: title }).getByText("Soon", { exact: true })).toHaveCount(0);
  }
  await expect(page.getByRole("region", { name: "Short courses" }).getByText("Soon", { exact: true })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("Manage CV opens the profile with the CV card focused, and the profile goes back home", async ({ page }) => {
  await login(page);
  await page.getByRole("region", { name: "Your CV" }).getByRole("link").first().click();
  await expect(page).toHaveURL(/\/seeker\/profile#cv$/);
  await expect(page.locator("#cv")).toBeVisible();
  await expect(page.locator("#cv").getByRole("heading")).toBeFocused();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Home" }).click();
  await expect(page).toHaveURL(/\/seeker$/);
});

test("the primary button goes to the profile", async ({ page }) => {
  await login(page);
  await page.getByRole("link", { name: /Complete your profile|Edit profile/ }).first().click();
  await expect(page).toHaveURL(/\/seeker\/profile$/);
});

test("every button and link on the home is at least 44px tall", async ({ page }) => {
  await login(page);
  const small = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("main a, main button")]
      .map((el) => ({ text: el.textContent?.trim(), h: el.getBoundingClientRect().height }))
      .filter((x) => x.h > 0 && x.h < 43.5),
  );
  expect(small).toEqual([]);
});

test.setTimeout(60_000);
for (const width of [360, 390, 768, 1024, 1440]) {
  test(`text on the welcome photo keeps 4.5:1 at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await login(page);
    const card = page.locator("section[aria-labelledby=welcome-title]");
    await card.scrollIntoViewIfNeeded();

    // Hide the text, photograph each text box, and read the lightest pixel behind it.
    const boxes = await card.evaluate((el) => {
      const out: { x: number; y: number; w: number; h: number; color: string; name: string }[] = [];
      for (const t of el.querySelectorAll<HTMLElement>("h1 span, h1 em, p, dt, dd")) {
        const r = t.getBoundingClientRect();
        // Measure the text itself, not the full line box of a block that is wider than its words.
        const range = document.createRange();
        range.selectNodeContents(t);
        const rr = range.getBoundingClientRect();
        out.push({ x: rr.x + scrollX, y: rr.y + scrollY, w: rr.width, h: rr.height || r.height, color: getComputedStyle(t).color, name: t.textContent ?? "" });
      }
      return out;
    });
    await page.addStyleTag({ content: "section[aria-labelledby=welcome-title] :is(h1,p,em,span,dd,dt){color:transparent!important}" });
    const shot = await page.screenshot({ fullPage: true });
    const base64 = shot.toString("base64");
    const results = await page.evaluate(
      async ({ base64, boxes, dpr }) => {
        const blob = await (await fetch(`data:image/png;base64,${base64}`)).blob();
        const bmp = await createImageBitmap(blob);
        const canvas = new OffscreenCanvas(bmp.width, bmp.height);
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(bmp, 0, 0);
        const lum = (r: number, g: number, b: number) => {
          const f = (v: number) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
        };
        return boxes.map((b) => {
          const x = Math.max(0, Math.floor(b.x * dpr));
          const y = Math.max(0, Math.floor(b.y * dpr));
          const w = Math.min(bmp.width - x, Math.ceil(b.w * dpr));
          const h = Math.min(bmp.height - y, Math.ceil(b.h * dpr));
          const [tr, tg, tb] = b.color.match(/[\d.]+/g)!.map(Number);
          const tl = lum(tr, tg, tb);
          const data = ctx.getImageData(x, y, Math.max(1, w), Math.max(1, h)).data;
          let worst = Infinity;
          for (let i = 0; i < data.length; i += 4) {
            const bl = lum(data[i], data[i + 1], data[i + 2]);
            const ratio = (Math.max(tl, bl) + 0.05) / (Math.min(tl, bl) + 0.05);
            if (ratio < worst) worst = ratio;
          }
          return { name: b.name.slice(0, 30), worst: Math.round(worst * 100) / 100 };
        });
      },
      { base64, boxes, dpr: await page.evaluate(() => window.devicePixelRatio) },
    );
    test.info().annotations.push({ type: "contrast", description: JSON.stringify(results) });
    for (const r of results) expect(r.worst, r.name).toBeGreaterThanOrEqual(4.5);
  });
}
