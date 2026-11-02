import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (...parts: string[]) => readFileSync(join(process.cwd(), ...parts), "utf8");

describe("page meta", () => {
  it("uses the canvas colour from tokens.css as the theme colour", () => {
    const tokens = read("src", "styles", "tokens.css");
    const canvas = /--color-canvas:\s*(#[0-9a-fA-F]{6})/.exec(tokens)?.[1];
    expect(canvas).toBeDefined();
    const layout = read("src", "app", "layout.tsx");
    expect(layout).toContain(`themeColor: "${canvas}"`);
  });

  it("covers the notch with viewport-fit=cover and never blocks zoom", () => {
    const layout = read("src", "app", "layout.tsx");
    expect(layout).toContain('viewportFit: "cover"');
    expect(layout).not.toMatch(/userScalable|maximumScale/);
  });

  it("loads its fonts through next/font, not from a stylesheet link", () => {
    const layout = read("src", "app", "layout.tsx");
    expect(layout).toContain('from "next/font/google"');
    expect(layout).toContain('display: "swap"');
    const css = read("src", "app", "globals.css") + read("src", "styles", "tokens.css");
    expect(css).not.toMatch(/fonts\.googleapis|@import url/);
  });
});
