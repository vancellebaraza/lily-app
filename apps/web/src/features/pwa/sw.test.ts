// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

/** Loads the real public/sw.js the way a test can: with `module` defined, so it exports instead of starting. */
function loadWorker(globals: Record<string, unknown> = {}) {
  const source = readFileSync(join(process.cwd(), "public", "sw.js"), "utf8");
  const host = { exports: {} as Record<string, unknown> };
  runInNewContext(source, { module: host, URL, Request, Response, Promise, Set, ...globals });
  return host.exports as {
    ruleFor: (request: Request, origin: string) => "static" | "page" | "pass";
    start: (scope: unknown) => void;
    cacheNameFor: (url: string) => string;
  };
}

const ORIGIN = "https://apptitude.example";
const at = (path: string, init: RequestInit = {}) => new Request(new URL(path, ORIGIN), init);
// Node's Request cannot be built with mode "navigate", so a page load is a plain object with the same fields.
const pageLoad = (path: string) => ({ url: new URL(path, ORIGIN).href, method: "GET", mode: "navigate", headers: new Headers() }) as unknown as Request;

describe("service worker fetch rules", () => {
  const { ruleFor } = loadWorker();

  it("never touches the API, whatever the method", () => {
    expect(ruleFor(at("/api/me"), ORIGIN)).toBe("pass");
    expect(ruleFor(at("/api/seeker/jobs?cursor=abc"), ORIGIN)).toBe("pass");
    expect(ruleFor(at("/api"), ORIGIN)).toBe("pass");
    expect(ruleFor(at("/api/auth/login", { method: "POST", body: "{}" }), ORIGIN)).toBe("pass");
    expect(ruleFor({ ...pageLoad("/api/files/cv.pdf") } as Request, ORIGIN)).toBe("pass");
  });

  it("sends signed-in pages to the network and never keeps them", () => {
    for (const path of ["/seeker", "/seeker/profile", "/employer/applicants", "/admin", "/superadmin/payments"]) {
      expect(ruleFor(pageLoad(path), ORIGIN)).toBe("page");
    }
  });

  it("leaves page data for client-side navigation alone", () => {
    expect(ruleFor(at("/seeker/profile?_rsc=1x2y"), ORIGIN)).toBe("pass");
    expect(ruleFor(at("/seeker/profile", { headers: { RSC: "1" } }), ORIGIN)).toBe("pass");
  });

  it("keeps only build files and the brand files", () => {
    expect(ruleFor(at("/_next/static/chunks/app-abc123.js"), ORIGIN)).toBe("static");
    expect(ruleFor(at("/_next/static/media/inter.woff2"), ORIGIN)).toBe("static");
    expect(ruleFor(at("/icon-192.png"), ORIGIN)).toBe("static");
    expect(ruleFor(at("/apptitude-logo.png"), ORIGIN)).toBe("static");
    expect(ruleFor(at("/_next/image?url=%2Fimages%2Fhero.jpg&w=640&q=75"), ORIGIN)).toBe("pass");
    expect(ruleFor(at("/images/landing-hero.jpg"), ORIGIN)).toBe("pass");
    expect(ruleFor(at("/mock/sample-cv.pdf"), ORIGIN)).toBe("pass");
    expect(ruleFor(at("/manifest.webmanifest"), ORIGIN)).toBe("pass");
  });

  it("ignores other sites and anything that is not a GET", () => {
    expect(ruleFor(new Request("https://cdn.other.example/_next/static/x.js"), ORIGIN)).toBe("pass");
    expect(ruleFor(at("/_next/static/x.js", { method: "HEAD" }), ORIGIN)).toBe("pass");
  });
});

describe("service worker events", () => {
  type Handler = (event: unknown) => void;
  let handlers: Record<string, Handler>;
  let store: Map<string, Map<string, Response>>;
  let put: Mock<(key: string) => void>;
  let network: Mock<(...args: unknown[]) => Promise<Response>>;
  let caches: { delete: Mock<(name: string) => Promise<boolean>>; keys: () => Promise<string[]>; open: (name: string) => Promise<unknown> };

  function boot() {
    handlers = {};
    store = new Map([["apptitude-old", new Map()]]);
    put = vi.fn<(key: string) => void>();
    const keyOf = (r: Request | string) => (typeof r === "string" ? new URL(r, ORIGIN).pathname : new URL(r.url).pathname);
    caches = {
      keys: async () => [...store.keys(), "someone-elses-cache"],
      delete: vi.fn(async (name: string) => store.delete(name)),
      open: async (name: string) => {
        if (!store.has(name)) store.set(name, new Map());
        const cache = store.get(name)!;
        return {
          match: async (r: Request | string) => cache.get(keyOf(r))?.clone(),
          put: async (r: Request | string, response: Response) => {
            put(keyOf(r));
            cache.set(keyOf(r), response);
          },
          add: async () => undefined,
        };
      },
    };
    const worker = loadWorker({ caches, fetch: (...args: unknown[]) => network(...args) });
    const scope = {
      location: new URL(`${ORIGIN}/sw.js?v=build2`),
      addEventListener: (type: string, handler: Handler) => (handlers[type] = handler),
      clients: { claim: vi.fn(async () => undefined) },
      skipWaiting: vi.fn(),
    };
    worker.start(scope);
    return scope;
  }

  async function dispatchFetch(request: Request) {
    let answer: Promise<Response> | undefined;
    handlers.fetch({ request, respondWith: (p: Promise<Response>) => (answer = p) });
    return answer;
  }

  beforeEach(() => {
    network = vi.fn(async () => new Response("from the network", { status: 200 }));
  });

  it("does not answer API calls, so nothing is stored", async () => {
    boot();
    expect(await dispatchFetch(at("/api/me"))).toBeUndefined();
    expect(await dispatchFetch(at("/seeker/profile?_rsc=1"))).toBeUndefined();
    expect(network).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });

  it("loads signed-in pages from the network without keeping a copy", async () => {
    boot();
    const response = await dispatchFetch(pageLoad("/seeker/profile"));
    expect(await response!.text()).toBe("from the network");
    expect(put).not.toHaveBeenCalled();
  });

  it("shows the offline page when a page cannot load", async () => {
    boot();
    store.set("apptitude-build2", new Map([["/offline", new Response("You are offline")]]));
    network = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const response = await dispatchFetch(pageLoad("/seeker/jobs"));
    expect(await response!.text()).toBe("You are offline");
    expect(put).not.toHaveBeenCalled();
  });

  it("keeps build files in the versioned cache", async () => {
    boot();
    // A same-origin answer, as the browser gives it (Node builds them as "default").
    network = vi.fn(async () => Object.defineProperty(new Response("js"), "type", { value: "basic" }));
    await dispatchFetch(at("/_next/static/chunks/main.js"));
    expect(put).toHaveBeenCalledWith("/_next/static/chunks/main.js");
    expect(store.get("apptitude-build2")?.has("/_next/static/chunks/main.js")).toBe(true);
  });

  it("drops its own old caches on activate, and only those", async () => {
    const scope = boot();
    store.set("apptitude-build2", new Map());
    let done: Promise<unknown> = Promise.resolve();
    handlers.activate({ waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
    expect(store.has("apptitude-old")).toBe(false);
    expect(store.has("apptitude-build2")).toBe(true);
    expect(caches.delete).not.toHaveBeenCalledWith("someone-elses-cache");
    expect(scope.clients.claim).toHaveBeenCalled();
  });

  it("waits for the person before taking over", () => {
    const scope = boot();
    handlers.message({ data: { type: "something else" } });
    expect(scope.skipWaiting).not.toHaveBeenCalled();
    handlers.message({ data: { type: "SKIP_WAITING" } });
    expect(scope.skipWaiting).toHaveBeenCalled();
  });
});
