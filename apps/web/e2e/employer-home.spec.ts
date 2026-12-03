import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const PASSWORD = "lily-demo-1234";

async function settled(page: Page) {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
}

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill("employer@lily.test");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL(/\/employer$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Otieno");
  await settled(page);
}

async function signupEmployer(page: Page) {
  await page.goto("/signup?role=employer");
  await page.getByLabel("Full name").fill("Amina Hassan");
  await page.getByLabel("Email").fill(`amina-${Date.now()}-${Math.round(Math.random() * 1e6)}@example.com`);
  await page.getByLabel("Phone number").fill("0712 345 678");
  await page.getByLabel("Password", { exact: true }).fill("a-long-password");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/pending-approval$/);
}

async function rejectCurrentEmployer(page: Page) {
  await page.evaluate(() => {
    const users = JSON.parse(window.localStorage.getItem("lily_mock_users") ?? "[]") as { approval_status: string | null; role: string }[];
    window.localStorage.setItem(
      "lily_mock_users",
      JSON.stringify(users.map((u) => (u.role === "employer" && u.approval_status === "pending" ? { ...u, approval_status: "rejected" } : u))),
    );
  });
  await page.reload();
}

async function expectNoAxeViolations(page: Page) {
  await settled(page);
  const result = await new AxeBuilder({ page }).analyze();
  expect(result.violations).toEqual([]);
}

test("the demo employer lands on the new home with the welcome card, two cards, a real Your jobs card, a real Find talent card and one Soon card", async ({ page }) => {
  await login(page);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Welcome,");
  await expect(page.getByRole("link", { name: "Set up your company" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Your company" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Next step" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Find talent" }).getByRole("link", { name: "Search candidates" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Unlocked contacts" }).getByText("Soon", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Your jobs" }).getByRole("link", { name: "Post your first job" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Your jobs" }).getByText("Soon", { exact: true })).toHaveCount(0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("filling in the company profile updates the ring and the strip, and a reload keeps them", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page);
  const strip = page.locator("section[aria-labelledby=welcome-title] dl");
  await expect(strip).toContainText("1 of 6");
  await page.getByRole("link", { name: "Add details" }).click();
  await expect(page).toHaveURL(/\/employer\/company$/);
  await page.getByLabel("Industry").fill("Retail");
  await page.getByLabel("Company size").fill("11-50");
  await page.getByLabel("Location").fill("Nairobi");
  await page.getByLabel("Website").fill("https://otieno.example.com");
  await page.getByLabel("About the company", { exact: true }).fill("We sell hardware across Nairobi.");
  await page.getByRole("button", { name: "Save company profile" }).click();
  await expect(page.getByText("Company profile saved.")).toBeVisible();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Home" }).click();
  await expect(page).toHaveURL(/\/employer$/);
  await expect(strip).toContainText("6 of 6");
  await expect(page.getByText("Your company profile is complete.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Your company" }).getByText("Everything is in place")).toBeVisible();
  await page.reload();
  await expect(strip).toContainText("6 of 6");
  await expect(page.getByRole("link", { name: "Edit company profile" }).first()).toBeVisible();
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

for (const width of [360, 1440]) {
  test(`the home passes an accessibility scan at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await login(page);
    await expectNoAxeViolations(page);
  });
}

for (const width of [360, 1440]) {
  test.describe(`waiting screen at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 } });

    test("a newly signed-up employer sees the pending card, a pill to the company profile, and passes a scan", async ({ page }) => {
      await signupEmployer(page);
      await expect(page.getByRole("heading", { level: 1, name: "We’re checking your account" })).toBeVisible();
      await expectNoAxeViolations(page);
      const pill = page.getByRole("link", { name: "Complete your company profile" });
      expect((await pill.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
      await pill.click();
      await expect(page).toHaveURL(/\/employer\/company$/);
    });

    test("a rejected employer sees the existing message, no action, and passes a scan", async ({ page }) => {
      await signupEmployer(page);
      await rejectCurrentEmployer(page);
      await expect(page.getByText("We couldn’t approve this employer account. Please contact Apptitude support if you think this is a mistake.")).toBeVisible();
      await expect(page.getByRole("link", { name: "Complete your company profile" })).toHaveCount(0);
      await expectNoAxeViolations(page);
    });
  });
}

test.setTimeout(60_000);
for (const width of [360, 390, 768, 1024, 1440]) {
  test(`text on the employer welcome photo keeps 4.5:1 at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await login(page);
    const card = page.locator("section[aria-labelledby=welcome-title]");
    await card.scrollIntoViewIfNeeded();

    const boxes = await card.evaluate((el) => {
      const out: { x: number; y: number; w: number; h: number; color: string; name: string }[] = [];
      for (const t of el.querySelectorAll<HTMLElement>("h1 span, h1 em, p, dt, dd")) {
        const r = t.getBoundingClientRect();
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
