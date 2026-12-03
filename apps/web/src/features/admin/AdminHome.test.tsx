import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApi } from "@/lib/api/client";
import type { Api } from "@/lib/api/client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "@/lib/api/mock";

const { holder } = vi.hoisted(() => ({ holder: { api: null as unknown as Api } }));
vi.mock("@/lib/api", async (original) => {
  const actual = await original<typeof import("@/lib/api")>();
  return { ...actual, api: new Proxy({}, { get: (_target, key) => Reflect.get(holder.api, key) }) as Api };
});
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/features/auth/session", () => ({ useSession: () => ({ user: { full_name: "Apptitude Admin", role: "admin" } }) }));

import { AdminHome } from "./AdminHome";

afterEach(cleanup);

async function adminApi() {
  const api = createApi(createMockFetch(createMemoryStore()));
  await api.login({ email: "admin@lily.test", password: DEMO_PASSWORD });
  return api;
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AdminHome />
    </QueryClientProvider>,
  );
}

const tile = (label: string) => screen.getByText(label, { selector: "p" }).closest("li") as HTMLElement;

describe("admin home", () => {
  it("shows the four counts from the API", async () => {
    holder.api = await adminApi();
    show();
    expect(await within(tile("Waiting for approval")).findByText("4")).toBeInTheDocument();
    expect(within(tile("Approved employers")).getByText("1")).toBeInTheDocument();
    expect(await within(tile("Job seekers")).findByText("3")).toBeInTheDocument();
    expect(await within(tile("Contact unlocks")).findByText("3")).toBeInTheDocument();
  });

  it("lists the most recent waiting employers, newest first, each linking to its details", async () => {
    holder.api = await adminApi();
    show();
    const region = (await screen.findByRole("heading", { name: "Waiting for approval", level: 2 })).closest("section") as HTMLElement;
    const links = await within(region).findAllByRole("link", { name: /Waiting$/ });
    expect(links[0]).toHaveTextContent("Company name not given");
    expect(links[1]).toHaveTextContent("Nyali Coastal");
    expect(links[0].getAttribute("href")).toMatch(/^\/admin\/approvals\?id=/);
    expect(within(region).getByRole("link", { name: "See all" })).toHaveAttribute("href", "/admin/approvals");
  });

  it("shows only five, newest first, when more are waiting", async () => {
    const real = await adminApi();
    const rows = Array.from({ length: 8 }, (_, n) => ({
      user_id: `u${n}`,
      full_name: `Person ${n}`,
      email: "",
      phone: "",
      status: "pending",
      company: { company_name: `Company ${n}`, industry: "", size: "", location: "", website: "", description: "" },
      created_at: `2026-11-0${n + 1}T00:00:00Z`,
      decided_at: null,
      reason: null,
    }));
    holder.api = { ...real, listApprovals: async () => ({ items: [...rows].reverse(), capped: false }) } as unknown as Api;
    show();
    const region = (await screen.findByRole("heading", { name: "Waiting for approval", level: 2 })).closest("section") as HTMLElement;
    const links = await within(region).findAllByRole("link", { name: /Waiting$/ });
    expect(links).toHaveLength(5);
    expect(links[0]).toHaveTextContent("Company 7");
    expect(within(tile("Waiting for approval")).getByText("8")).toBeInTheDocument();
  });

  it("has a real empty state and shows zero, not a made-up number", async () => {
    const real = await adminApi();
    holder.api = { ...real, listApprovals: async () => ({ items: [], capped: false }) } as unknown as Api;
    show();
    expect(await screen.findByText("No employers are waiting")).toBeInTheDocument();
    expect(within(tile("Waiting for approval")).getByText("0")).toBeInTheDocument();
  });

  it("says 1,000+ when it stopped reading pages", async () => {
    const real = await adminApi();
    holder.api = { ...real, countUnlocks: async () => ({ count: 1000, capped: true }) } as unknown as Api;
    show();
    expect(await within(tile("Contact unlocks")).findByText("1,000+")).toBeInTheDocument();
  });

  it("loads each number on its own: one failing tile shows an error with Try again and the rest still show", async () => {
    const real = await adminApi();
    let fail = true;
    holder.api = {
      ...real,
      countUnlocks: () => (fail ? Promise.reject(new Error("down")) : real.countUnlocks()),
    } as unknown as Api;
    show();
    const unlocks = tile("Contact unlocks");
    expect(await within(unlocks).findByRole("alert")).toHaveTextContent("Couldn’t load this.");
    expect(await within(tile("Waiting for approval")).findByText("4")).toBeInTheDocument();
    fail = false;
    await userEvent.click(within(unlocks).getByRole("button", { name: "Try again" }));
    expect(await within(unlocks).findByText("3")).toBeInTheDocument();
  });

  it("shows loading states while the numbers come in", async () => {
    holder.api = { listApprovals: () => new Promise(() => {}), countUnlocks: () => new Promise(() => {}), countSeekers: () => new Promise(() => {}) } as unknown as Api;
    show();
    expect(screen.getByRole("status", { name: "Loading waiting employers" })).toBeInTheDocument();
    expect(screen.getByText("Loading waiting for approval")).toBeInTheDocument();
  });

  it("shows an error with Try again when the waiting list cannot load", async () => {
    const real = await adminApi();
    holder.api = { ...real, listApprovals: () => Promise.reject(new Error("down")) } as unknown as Api;
    show();
    expect(await screen.findByText(/couldn’t load the employers who are waiting/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Try again" }).length).toBeGreaterThanOrEqual(1);
  });
});
