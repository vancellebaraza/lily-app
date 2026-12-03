import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("staging safety", () => {
  it("production (the default) is open to search engines", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_ENV", "");
    const { default: robots } = await import("@/app/robots");
    expect(robots()).toEqual({ rules: { userAgent: "*", allow: "/" } });
  });

  it("staging disallows everything", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_ENV", "staging");
    const { default: robots } = await import("@/app/robots");
    expect(robots()).toEqual({ rules: { userAgent: "*", disallow: "/" } });
  });
});
