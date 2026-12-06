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

import { PaymentsPage } from "./PaymentsPage";
import { paymentTotals } from "./records";
import { PaymentsReport } from "./reports";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

/** The demo with a year of payments (well over 1,000). */
async function signIn() {
  const api = createApi(createMockFetch(createMemoryStore(), Date.now, { seedHistory: true }));
  await api.login({ email: "superadmin@lily.test", password: DEMO_PASSWORD });
  holder.api = api;
  return api;
}
const since = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
function wrap(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
const tiles = () => within(screen.getByRole("list", { name: "Payment totals" })).getAllByRole("listitem");
const rows = () => within(screen.getByRole("table", { name: /payments/i })).getAllByRole("row").slice(1);

describe("superadmin: payments page", () => {
  it("the totals are counted from every payment in the period", { timeout: 20_000 }, async () => {
    const api = await signIn();
    wrap(<PaymentsPage />);
    await screen.findByText(/^Showing 1–/);
    const expected = paymentTotals((await api.listAdminPaymentsSince(since(30))).items);
    const [paidKes, paid, pending, review, failed] = tiles();
    expect(paidKes).toHaveTextContent(expected.paidKes.toLocaleString("en-KE"));
    expect(paid).toHaveTextContent(new RegExp(`Paid${expected.paid.toLocaleString("en-KE")}of ${expected.all.toLocaleString("en-KE")} payments`));
    expect(pending).toHaveTextContent(String(expected.pending));
    expect(review).toHaveTextContent(String(expected.needsReview));
    expect(failed).toHaveTextContent(String(expected.failed));
  });

  it("the year reads past 1,000 payments and pages 50 at a time", { timeout: 30_000 }, async () => {
    const user = userEvent.setup();
    const api = await signIn();
    const total = (await api.listAdminPaymentsSince(since(365))).items.length;
    expect(total).toBeGreaterThan(1000);
    wrap(<PaymentsPage />);
    await screen.findByText(/^Showing 1–/);
    await user.click(screen.getByRole("button", { name: "Year" }));
    expect(await screen.findByText(`Showing 1–50 of ${total.toLocaleString("en-KE")}`, {}, { timeout: 10_000 })).toBeInTheDocument();
    expect(rows()).toHaveLength(50);
    const first = rows()[0].textContent;
    await user.click(screen.getByRole("button", { name: /Older/ }));
    expect(screen.getByText(`Showing 51–100 of ${total.toLocaleString("en-KE")}`)).toBeInTheDocument();
    expect(rows()[0].textContent).not.toBe(first);
    await user.click(screen.getByRole("button", { name: /Newer/ }));
    expect(rows()[0].textContent).toBe(first);
  });

  it("the status filter and the search narrow the list", { timeout: 20_000 }, async () => {
    const user = userEvent.setup();
    const api = await signIn();
    wrap(<PaymentsPage />);
    await screen.findByText(/^Showing 1–/);
    await user.selectOptions(screen.getByLabelText("Status"), "failed");
    for (const row of rows()) expect(within(row).getByText("Failed")).toBeInTheDocument();
    expect(window.location.search).toContain("status=failed");

    await user.selectOptions(screen.getByLabelText("Status"), "all");
    const receipt = (await api.listAdminPaymentsSince(since(30))).items.find((p) => p.mpesa_receipt)!.mpesa_receipt!;
    await user.type(screen.getByRole("searchbox", { name: /search payments/i }), receipt.toLowerCase());
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent(receipt);

    await user.clear(screen.getByRole("searchbox", { name: /search payments/i }));
    await user.type(screen.getByRole("searchbox", { name: /search payments/i }), "no such employer");
    expect(screen.getByText("No payments match")).toBeInTheDocument();
  });

  it("a row opens a read-only panel with the details", { timeout: 20_000 }, async () => {
    const user = userEvent.setup();
    await signIn();
    wrap(<PaymentsPage />);
    await screen.findByText(/^Showing 1–/);
    await user.selectOptions(screen.getByLabelText("Status"), "paid");
    await user.click(rows()[0]);
    const panel = screen.getByRole("dialog");
    expect(panel).toHaveTextContent("M-Pesa reference");
    expect(panel).toHaveTextContent(/KES [\d,]+/);
    expect(panel).toHaveTextContent("Paid");
    expect(within(panel).queryByRole("button", { name: /confirm|reject|resolve/i })).toBeNull();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    // Rows open from the keyboard too.
    rows()[1].focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("the report has the logo, period, totals and every entry", { timeout: 30_000 }, async () => {
    const api = await signIn();
    const items = (await api.listAdminPaymentsSince(since(30))).items;
    wrap(<PaymentsReport period={30} status="all" query="" />);
    await waitFor(() => expect(screen.getByRole("article", { name: "Payments report" })).toHaveAttribute("data-report-ready", "true"), { timeout: 10_000 });
    expect(screen.getByRole("img", { name: "Apptitude" })).toBeInTheDocument();
    expect(screen.getByText("30 days (the last 30 days)")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Payment totals" })).getAllByRole("listitem")[0]).toHaveTextContent(paymentTotals(items).paidKes.toLocaleString("en-KE"));
    expect(rows()).toHaveLength(items.length);
    // Plain rows in print: nothing to click.
    expect(rows()[0]).not.toHaveAttribute("tabindex");
  });

  it("the report keeps the status filter", { timeout: 20_000 }, async () => {
    await signIn();
    wrap(<PaymentsReport period={365} status="needs_review" query="" />);
    await waitFor(() => expect(screen.getByRole("article", { name: "Payments report" })).toHaveAttribute("data-report-ready", "true"), { timeout: 10_000 });
    expect(screen.getByText("Held for review", { selector: "dd" })).toBeInTheDocument();
    for (const row of rows()) expect(row).toHaveTextContent("Held for review");
  });
});
