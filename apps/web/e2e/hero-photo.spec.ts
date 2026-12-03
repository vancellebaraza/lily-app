import { expect, test, type Browser, type Page } from "@playwright/test";

/**
 * From 1280px the hero photo is a fixed-size picture pinned to the card's right edge, so it must
 * measure the same in CSS px at every width and at every browser zoom. Browser zoom is emulated
 * the way a browser really does it: the window keeps its physical size, so the CSS viewport gets
 * larger (1440 / 0.67 = 2149 CSS px) and deviceScaleFactor drops to the zoom level.
 */
const widths = [1280, 1440, 1898, 2560] as const;
const zooms = [
  { label: "67% zoom", zoom: 0.67 },
  { label: "80% zoom", zoom: 0.8 },
] as const;

async function open(browser: Browser, width: number, height: number, deviceScaleFactor = 1) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor, reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.goto("/", { waitUntil: "load" });
  await page.locator("img[src*='landing-hero']").first().evaluate((img: HTMLImageElement) => img.decode());
  return { page, close: () => context.close() };
}

async function measure(page: Page) {
  return page.evaluate(() => {
    const img = document.querySelector("img[src*='landing-hero']") as HTMLImageElement;
    const card = img.closest("section") as HTMLElement;
    const i = img.getBoundingClientRect();
    const c = card.getBoundingClientRect();
    const r = (n: number) => Math.round(n * 100) / 100;
    return { width: r(i.width), height: r(i.height), fromRight: r(c.right - i.right), fromTop: r(i.top - c.top), cardHeight: r(c.height) };
  });
}

test("from 1280 up the card is the window minus a 14px inset on the left, right and top, with no width cap, and the content column stops at 90rem", async ({ browser }) => {
  for (const w of widths) {
    const s = await open(browser, w, 900);
    const m = await s.page.evaluate(() => {
      const card = document.querySelector("section[aria-label='Welcome']")!.getBoundingClientRect();
      const mark = document.querySelector("header a[aria-label='Apptitude home']")!.getBoundingClientRect();
      const h1 = document.querySelector("h1")!.getBoundingClientRect();
      return { left: card.left, right: window.innerWidth - card.right, top: card.top, width: card.width, markLeft: mark.left, h1Left: h1.left, vw: window.innerWidth };
    });
    expect({ left: m.left, right: m.right, top: m.top, width: m.width }).toEqual({ left: 14, right: 14, top: 14, width: w - 28 });
    // The wordmark and the headline share one left edge, and on very wide windows that edge is inside the 90rem (1440px) column, not at the card edge.
    expect(Math.abs(m.markLeft - m.h1Left)).toBeLessThanOrEqual(1);
    if (w > 1468) expect(m.h1Left).toBeCloseTo((w - 1440) / 2 + 56, 0);
    await s.close();
  }
});

test("the hero photo has the same size and position at 1280, 1440, 1898 and 2560 wide and at 67% and 80% zoom", async ({ browser }) => {
  const results: Record<string, Awaited<ReturnType<typeof measure>>> = {};
  for (const w of widths) {
    const s = await open(browser, w, 900);
    results[`${w}px`] = await measure(s.page);
    await s.close();
  }
  for (const { label, zoom } of zooms) {
    const s = await open(browser, Math.round(1440 / zoom), Math.round(900 / zoom), zoom);
    results[`1440px, ${label}`] = await measure(s.page);
    await s.close();
  }
  test.info().annotations.push({ type: "hero-photo", description: JSON.stringify(results) });
  // Short laptop windows: the card follows the window height (between 36rem and 54rem) and crops the photo's bottom; the photo itself does not change.
  for (const [w, h] of [
    [1366, 768],
    [1536, 730],
  ] as const) {
    const s = await open(browser, w, h);
    results[`${w}x${h}`] = await measure(s.page);
    await s.close();
  }
  const same = (m: (typeof results)[string]) => ({ width: m.width, height: m.height, fromRight: m.fromRight, fromTop: m.fromTop });
  const [first, ...rest] = Object.values(results);
  expect(same(first)).toEqual({ width: 1536, height: 864, fromRight: 0, fromTop: 0 });
  for (const m of rest) expect(same(m)).toEqual(same(first));
});

for (const [w, h] of [
  [1366, 768],
  [1536, 730],
] as const) {
  test(`at ${w}x${h} the headline and both buttons are fully visible without scrolling`, async ({ browser }) => {
    const s = await open(browser, w, h);
    const fits = await s.page.evaluate(() => {
      const items = [
        document.querySelector("h1"),
        document.querySelector("a[href='/signup?role=seeker']"),
        document.querySelector("a[href='/signup?role=employer']"),
      ].map((el) => el!.getBoundingClientRect());
      return items.every((r) => r.top >= 0 && r.bottom <= window.innerHeight);
    });
    expect(fits).toBe(true);
    await s.page.screenshot({ path: test.info().outputPath(`hero-${w}x${h}.png`) });
    await s.close();
  });
}

test("the left edge of the photo fades into the navy with no seam at 2560 wide", async ({ browser }) => {
  test.setTimeout(60_000);
  const s = await open(browser, 2560, 900);
  await s.page.addStyleTag({ content: "header *, section[aria-label='Welcome'] * { color: transparent !important; }" });
  const clip = await s.page.evaluate(() => {
    const card = document.querySelector("section[aria-label='Welcome']") as HTMLElement;
    const r = card.getBoundingClientRect();
    return { x: r.left + 4, y: r.top + 180, width: 420, height: 520 };
  });
  const shot = await s.page.screenshot({ clip });
  const steps = await s.page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const cv = document.createElement("canvas");
    cv.width = img.width;
    cv.height = img.height;
    const ctx = cv.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
    const col: number[] = [];
    for (let x = 0; x < cv.width; x++) {
      let sum = 0;
      for (let y = 0; y < cv.height; y++) {
        const o = (y * cv.width + x) * 4;
        sum += 0.2126 * d[o] + 0.7152 * d[o + 1] + 0.0722 * d[o + 2];
      }
      col.push(sum / cv.height);
    }
    let max = 0;
    for (let x = 1; x < col.length; x++) max = Math.max(max, Math.abs(col[x] - col[x - 1]));
    return { max, first: col[0], last: col[col.length - 1] };
  }, shot.toString("base64"));
  test.info().annotations.push({ type: "seam", description: JSON.stringify(steps) });
  // Column-to-column brightness never jumps by more than 2 out of 255: a hard edge would show as 10 or more.
  expect(steps.max).toBeLessThan(2);
  await s.close();
});

test("text over the hero photo keeps at least 4.5:1 contrast at 1280, 1440, 1898 and 2560", async ({ browser }) => {
  test.setTimeout(120_000);
  const worst: Record<string, Record<string, number>> = {};
  for (const w of widths) {
    const s = await open(browser, w, 900);
    const page = s.page;
    // Text boxes first (tight to the glyph runs), then hide the text and read what is behind each box.
    const boxes = await page.evaluate(() => {
      const out: { name: string; x: number; y: number; w: number; h: number; color: string }[] = [];
      const add = (name: string, el: Element | null) => {
        if (!el) return;
        const range = document.createRange();
        range.selectNodeContents(el);
        const rects = Array.from(range.getClientRects());
        const color = getComputedStyle(el).color;
        rects.forEach((r, i) => out.push({ name: `${name}${rects.length > 1 ? ` ${i + 1}` : ""}`, x: r.left, y: r.top, w: r.width, h: r.height, color }));
      };
      document.querySelectorAll("h1 > span").forEach((el, i) => add(`Headline line ${i + 1}`, el));
      add("Supporting text", document.querySelector("section[aria-label='Welcome'] p"));
      document.querySelectorAll("nav[aria-label='Sections'] a").forEach((el) => add(`Nav: ${el.textContent}`, el));
      add("Wordmark", document.querySelector("header a[aria-label='Apptitude home']"));
      return out;
    });
    await page.addStyleTag({ content: "header *, section[aria-label='Welcome'] * { color: transparent !important; }" });
    const shot = await page.screenshot();
    const scores = await page.evaluate(
      async ({ b64, boxes }) => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        const cv = document.createElement("canvas");
        cv.width = img.width;
        cv.height = img.height;
        const ctx = cv.getContext("2d")!;
        ctx.drawImage(img, 0, 0);
        const lin = (v: number) => {
          const c = v / 255;
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        };
        const lum = (r: number, g: number, b: number) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
        const out: Record<string, number> = {};
        for (const b of boxes) {
          const m = b.color.match(/\d+(\.\d+)?/g)!.map(Number);
          const text = lum(m[0], m[1], m[2]);
          const x = Math.max(0, Math.floor(b.x));
          const y = Math.max(0, Math.floor(b.y));
          const w = Math.max(1, Math.min(cv.width - x, Math.ceil(b.w)));
          const h = Math.max(1, Math.min(cv.height - y, Math.ceil(b.h)));
          const d = ctx.getImageData(x, y, w, h).data;
          let lightest = 0;
          for (let i = 0; i < d.length; i += 4) lightest = Math.max(lightest, lum(d[i], d[i + 1], d[i + 2]));
          const ratio = (Math.max(text, lightest) + 0.05) / (Math.min(text, lightest) + 0.05);
          const key = b.name.replace(/ \d+$/, "");
          out[key] = Math.min(out[key] ?? Infinity, ratio);
        }
        return out;
      },
      { b64: shot.toString("base64"), boxes },
    );
    worst[`${w}px`] = scores;
    await s.close();
  }
  test.info().annotations.push({ type: "contrast", description: JSON.stringify(worst) });
  for (const [width, scores] of Object.entries(worst)) {
    for (const [name, ratio] of Object.entries(scores)) expect(ratio, `${name} at ${width}`).toBeGreaterThanOrEqual(4.5);
  }
});
