import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import manifest from "@/app/manifest";
import { Wordmark } from "@/components/layout/Wordmark";
import { BrandTile } from "./Brand";

const PUBLIC = join(process.cwd(), "public");
const BRAND_FILES = [
  "favicon.ico",
  "favicon-16.png",
  "favicon-32.png",
  "apple-touch-icon.png",
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-512.png",
  "og-image.png",
  "apptitude-logo.webp",
  "apptitude-logo.png",
  "sidebar-tile-512.png",
];

describe("brand", () => {
  it.each(BRAND_FILES)("public/%s is there", (file) => {
    expect(existsSync(join(PUBLIC, file))).toBe(true);
  });

  it("the manifest is Apptitude's, with a maskable icon", () => {
    const m = manifest();
    expect(m.name).toBe("Apptitude");
    expect(m.icons).toContainEqual(expect.objectContaining({ src: "/icon-maskable-512.png", purpose: "maskable" }));
    for (const icon of m.icons ?? []) expect(existsSync(join(PUBLIC, icon.src))).toBe(true);
  });

  it("the layout wires the icons, the share image and the right words", () => {
    const layout = readFileSync(join(process.cwd(), "src/app/layout.tsx"), "utf8");
    for (const file of ["/favicon.ico", "/favicon-16.png", "/favicon-32.png", "/apple-touch-icon.png", "/icon-192.png", "/icon-512.png", "/og-image.png"]) {
      expect(layout).toContain(`"${file}"`);
    }
    expect(layout).toContain('card: "summary_large_image"');
    expect(layout).toMatch(/Apptitude · Find jobs\. Grow your career\./);
    // No old favicon in app/: it would add a second icon link next to the metadata ones.
    expect(existsSync(join(process.cwd(), "src/app/favicon.ico"))).toBe(false);
  });

  it("the logo is a home link with the WebP and a PNG fallback, sized", () => {
    const { container } = render(<Wordmark />);
    expect(screen.getByRole("link", { name: "Apptitude home" })).toHaveAttribute("href", "/");
    expect(container.querySelector('source[type="image/webp"]')).toHaveAttribute("srcset", "/apptitude-logo.webp");
    const img = container.querySelector("img")!;
    expect(img.getAttribute("src")).toContain("apptitude-logo.png");
    expect(img).toHaveAttribute("width");
    expect(img).toHaveAttribute("height", "48");
  });

  it("the tile is the brand pack's sidebar tile, decorative", () => {
    const { container } = render(<BrandTile size={40} />);
    const img = container.querySelector("img")!;
    expect(img.getAttribute("src")).toContain("sidebar-tile-512.png");
    expect(img).toHaveAttribute("alt", "");
    expect(img).toHaveAttribute("width", "40");
  });
});
