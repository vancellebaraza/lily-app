import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

type Rule = { source: string; headers: { key: string; value: string }[] };
async function rules(): Promise<Rule[]> {
  const { default: config } = await import("../../next.config");
  return (await config.headers!()) as Rule[];
}
const valuesFor = (list: Rule[], source: string, key: string) =>
  list.filter((r) => r.source === source).flatMap((r) => r.headers).filter((h) => h.key === key).map((h) => h.value);

describe("response headers", () => {
  it("every page gets the basic security headers", async () => {
    const list = await rules();
    const all = (key: string) => valuesFor(list, "/:path*", key);
    expect(all("X-Content-Type-Options")).toEqual(["nosniff"]);
    expect(all("X-Frame-Options")).toEqual(["DENY"]);
    expect(all("Referrer-Policy")).toEqual(["strict-origin-when-cross-origin"]);
    expect(all("Permissions-Policy")[0]).toContain("camera=()");
    expect(all("Content-Security-Policy")).toEqual([]);
  });

  it("the pages that carry a one-time token in the address send no referrer", async () => {
    const list = await rules();
    for (const path of ["/verify-email", "/forgot-password", "/reset-password"]) {
      expect(valuesFor(list, path, "Referrer-Policy")).toEqual(["no-referrer"]);
    }
  });

  it("signed-in areas are never kept by a shared cache", async () => {
    const list = await rules();
    for (const area of ["/seeker/:path*", "/employer/:path*", "/admin/:path*", "/pending-approval"]) {
      expect(valuesFor(list, area, "Cache-Control")[0]).toMatch(/private/);
      expect(valuesFor(list, area, "Cache-Control")[0]).toMatch(/no-store/);
    }
  });

  it("no noindex in production", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_ENV", "");
    expect(valuesFor(await rules(), "/:path*", "X-Robots-Tag")).toEqual([]);
  });

  it("noindex everywhere on staging", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_ENV", "staging");
    expect(valuesFor(await rules(), "/:path*", "X-Robots-Tag")).toEqual(["noindex, nofollow"]);
  });
});
