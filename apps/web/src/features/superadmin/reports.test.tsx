import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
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
vi.mock("@/features/auth/session", () => ({
  useSession: () => ({ user: { id: "00000000-0000-4000-8000-000000000004", email: "superadmin@lily.test", full_name: "Apptitude Superadmin", role: "superadmin" } }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/superadmin" }));

import { parsePeriod, parseScope } from "./overview";
import { AuditReport, OverviewReport } from "./reports";
import { SuperadminHome } from "./SuperadminHome";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function signIn() {
  const api = createApi(createMockFetch(createMemoryStore()));
  await api.login({ email: "superadmin@lily.test", password: DEMO_PASSWORD });
  holder.api = api;
  return api;
}
function wrap(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
const sheet = () => screen.getByRole("article", { name: /report/i });

describe("superadmin: PDF reports", () => {
  it("the Overview has a Download PDF link that carries the period", async () => {
    const user = userEvent.setup();
    await signIn();
    wrap(<SuperadminHome />);
    const link = screen.getByRole("link", { name: /Download PDF/ });
    expect(link).toHaveAttribute("href", "/superadmin/report?period=30&scope=all");
    await user.click(screen.getByRole("button", { name: "90 days" }));
    expect(link).toHaveAttribute("href", "/superadmin/report?period=90&scope=all");
  });

  it("the Overview report has the logo, title, date made, period, tiles and charts", async () => {
    await signIn();
    wrap(<OverviewReport period={90} scope="all" />);
    await waitFor(() => expect(sheet()).toHaveAttribute("data-report-ready", "true"));
    const s = within(sheet());
    expect(s.getByRole("img", { name: "Apptitude" })).toHaveAttribute("src", "/apptitude-logo.png");
    expect(s.getByRole("heading", { level: 1, name: "Overview report" })).toBeInTheDocument();
    expect(s.getByText("Made")).toBeInTheDocument();
    expect(s.getByText(/^90 days \(the last 90 days\)$/)).toBeInTheDocument();
    expect(s.getByRole("list", { name: "Key numbers" })).toHaveTextContent("Employers waiting");
    // Tiles are plain in print, not links.
    expect(within(s.getByRole("list", { name: "Key numbers" })).queryAllByRole("link")).toHaveLength(0);
    expect(s.getByRole("table", { name: "Employers by approval status, as of today" })).toBeInTheDocument();
    expect(s.getByRole("table", { name: "Payments started in the last 90 days by status" })).toBeInTheDocument();
    expect(s.getByRole("img", { name: /sign-ups in the last 90 days/ })).toBeInTheDocument();
    expect(s.getByText("Needs attention")).toBeInTheDocument();
  });

  it("'Save as PDF' waits for the data, then opens the print window", async () => {
    const user = userEvent.setup();
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    await signIn();
    wrap(<OverviewReport period={30} scope="all" />);
    expect(screen.getByRole("button", { name: /Preparing/ })).toBeDisabled();
    await waitFor(() => expect(sheet()).toHaveAttribute("data-report-ready", "true"));
    await user.click(screen.getByRole("button", { name: /Save as PDF/ }));
    expect(print).toHaveBeenCalledOnce();
  });

  it("the audit report lists every entry for the filters, not just one page", async () => {
    await signIn();
    wrap(<AuditReport filters={{ action: "", actor: "", from: "", to: "" }} />);
    await waitFor(() => expect(sheet()).toHaveAttribute("data-report-ready", "true"));
    const table = screen.getByRole("table", { name: /audit log entries/i });
    const count = within(table).getAllByRole("row").length - 1;
    expect(count).toBeGreaterThan(50);
    expect(screen.getByText(new RegExp(`^${count} entries, newest first`))).toBeInTheDocument();
    expect(within(sheet()).getByText("All dates")).toBeInTheDocument();
    expect(within(sheet()).getByText("All actions")).toBeInTheDocument();
  });

  it("the audit report keeps the action, person and dates chosen", async () => {
    await signIn();
    wrap(<AuditReport filters={{ action: "approval.approve", actor: "admin@lily.test", from: "2026-10-01", to: "2026-11-30" }} />);
    await waitFor(() => expect(sheet()).toHaveAttribute("data-report-ready", "true"));
    const rows = within(screen.getByRole("table", { name: /audit log entries/i })).getAllByRole("row").slice(1);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row).toHaveTextContent("Employer approved");
      expect(row).toHaveTextContent("admin@lily.test");
      const at = row.querySelector("time")!.getAttribute("dateTime")!;
      expect(at >= "2026-09-30" && at <= "2026-12-01").toBe(true);
    }
    const s = within(sheet());
    expect(s.getByText("Employer approved", { selector: "dd" })).toBeInTheDocument();
    expect(s.getByText("admin@lily.test", { selector: "dd" })).toBeInTheDocument();
    expect(s.getByText(/1 October 2026 – 30 November 2026/)).toBeInTheDocument();
  });

  it("reads the period and scope from the address safely", () => {
    expect(parsePeriod("90")).toBe(90);
    expect(parsePeriod("365")).toBe(365);
    expect(parsePeriod("7")).toBe(30);
    expect(parsePeriod(undefined)).toBe(30);
    expect(parseScope("employers")).toBe("employers");
    expect(parseScope("<script>")).toBe("all");
  });

  it("the print styles make a clean A4 file", () => {
    const css = readFileSync(join(process.cwd(), "src/styles/admin-theme.css"), "utf8");
    const print = css.slice(css.indexOf("@page"));
    expect(print).toMatch(/size:\s*A4/);
    expect(print).toContain('content: "Generated by Apptitude"');
    expect(print).toMatch(/counter\(page\)/);
    expect(print).toMatch(/print-color-adjust:\s*exact/);
    expect(print).toMatch(/\.ac-print-block[^{]*\{[^}]*break-inside:\s*avoid/);
    expect(print).toMatch(/\.ac-rail[^{]*\.ac-no-print[^{]*\{\s*display:\s*none/);
  });
});
