import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

const session = { user: { id: "1" }, csrf_token: "t" };

describe("choosing between live and mock", () => {
  it("in live mode, calls the real fetch on /api and never builds the mock", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_MODE", "live");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(session), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const mockModule = await import("./mock");
    const createMockFetch = vi.spyOn(mockModule, "createMockFetch");

    const { api, apiMode } = await import("./index");
    await api.me();

    expect(apiMode).toBe("live");
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/me", expect.objectContaining({ method: "GET" }));
    expect(createMockFetch).not.toHaveBeenCalled();
  });

  it("in mock mode, never calls the network", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_MODE", "mock");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { api, apiMode } = await import("./index");
    expect(apiMode).toBe("mock");
    // Nobody is signed in, so the mock answers 401 itself.
    await expect(api.me()).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses to start the mock backend in live mode", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_MODE", "live");
    const { createBrowserStore, createMemoryStore, createMockFetch } = await import("./mock");
    expect(() => createBrowserStore()).toThrow(/cannot be used/);
    expect(() => createMockFetch(createMemoryStore())).toThrow(/cannot be used/);
  });
});
