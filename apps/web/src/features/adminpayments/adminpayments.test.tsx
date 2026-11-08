import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, createApi } from "@/lib/api/client";
import type { Api } from "@/lib/api/client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "@/lib/api/mock";
import type { AdminPayment } from "@/lib/api/types";

const { holder, route } = vi.hoisted(() => ({
  holder: { api: null as unknown as Api },
  route: { search: "", push: null as unknown as (url: string, options?: unknown) => void },
}));
vi.mock("@/lib/api", async (original) => {
  const actual = await original<typeof import("@/lib/api")>();
  return { ...actual, aiDemo: null, api: new Proxy({}, { get: (_target, key) => Reflect.get(holder.api, key) }) as Api };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: (url: string, options?: unknown) => route.push(url, options) }),
  usePathname: () => "/admin/payments",
  useSearchParams: () => new URLSearchParams(route.search),
}));

import { PaymentsPage } from "./PaymentsPage";
import { statusWord, reviewWords, failureWords } from "./words";

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PaymentsPage />
    </QueryClientProvider>,
  );
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  route.search = "";
});

const apiError = (status: number, code: string, message: string, retryAfter: number | null = null) => new ApiError(status, code as never, message, {}, retryAfter);
const payment = (n: number, over: Partial<AdminPayment> = {}): AdminPayment => ({
  id: `p${n}`,
  employer_id: `e${n}`,
  employer_name: `Employer ${n}`,
  target_type: "unlock",
  target_id: `c${n}`,
  amount_kes: 500,
  phone: "*********123",
  status: "paid",
  mpesa_receipt: `REC${n}`,
  failure_reason: null,
  review_reason: null,
  reported_amount_kes: null,
  reported_receipt: null,
  created_at: "2026-11-05T10:05:00.000Z",
  expires_at: "2026-11-05T10:07:00.000Z",
  paid_at: "2026-11-05T10:05:40.000Z",
  last_queried_at: null,
  ...over,
});
const held = (n: number, over: Partial<AdminPayment> = {}) =>
  payment(n, { status: "needs_review", mpesa_receipt: null, paid_at: null, review_reason: "amount_mismatch", reported_amount_kes: 50, reported_receipt: "SK9Z8Y7X6W", ...over });
function stub(listAdminPayments: Api["listAdminPayments"]) {
  holder.api = { listAdminPayments } as unknown as Api;
  route.push = vi.fn();
}
const page = (items: AdminPayment[], count = 0, next: string | null = null) => ({ items, next_cursor: next, needs_review_count: count });

describe("the payments list", () => {
  it("shows employer, status word, amount, masked phone and date for each payment, newest first as sent", async () => {
    stub(async () => page([payment(2, { status: "failed", failure_reason: "insufficient_funds", mpesa_receipt: null, paid_at: null }), payment(1)]));
    show();
    const rows = await screen.findAllByRole("article");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByRole("heading", { name: "Employer 2" })).toBeInTheDocument();
    expect(within(rows[0]).getByText("Failed")).toBeInTheDocument();
    expect(within(rows[0]).getByText("The phone did not have enough money.")).toBeInTheDocument();
    expect(within(rows[0]).getByText("KES 500")).toBeInTheDocument();
    expect(within(rows[0]).getByText("*********123")).toBeInTheDocument();
    expect(within(rows[0]).getByText("Unlock of a candidate’s contact details")).toBeInTheDocument();
    expect(within(rows[1]).getAllByText("Paid").length).toBeGreaterThan(0);
    expect(within(rows[1]).getByText("REC1")).toBeInTheDocument();
    expect(screen.getByText("2 payments, newest first")).toBeInTheDocument();
  });

  it("shows the API's `succeeded` as Paid, the same word as `paid`, and an unknown status as it came", () => {
    expect(statusWord("paid")).toBe("Paid");
    expect(statusWord("succeeded")).toBe("Paid");
    expect(statusWord("needs_review")).toBe("Needs review");
    expect(statusWord("refunded")).toBe("refunded");
  });

  it("is read only: no button but the filters, Show more, and Show the payments to review", async () => {
    stub(async () => page([held(1), payment(2)], 1));
    show();
    await screen.findAllByRole("article");
    const names = screen.getAllByRole("button").map((b) => b.textContent);
    expect(names.every((n) => /^(Needs review|All|Paid|Pending|Failed|Expired|Show the payments to review)/.test(n ?? ""))).toBe(true);
    expect(screen.queryByRole("button", { name: /approve|refund|resolve|release|retry/i })).not.toBeInTheDocument();
    expect(screen.getByText(/Resolving a payment is not available yet/)).toBeInTheDocument();
  });

  it("asks the API for the chosen status, and pressing a filter writes it into the address", async () => {
    const listAdminPayments = vi.fn(async () => page([payment(1)]));
    stub(listAdminPayments as unknown as Api["listAdminPayments"]);
    route.search = "status=failed";
    show();
    await screen.findAllByRole("article");
    expect(listAdminPayments).toHaveBeenCalledWith("failed", null);
    const failed = screen.getByRole("button", { name: "Failed" });
    expect(failed).toHaveAttribute("aria-pressed", "true");
    await userEvent.setup().click(screen.getByRole("button", { name: "Paid" }));
    expect(route.push).toHaveBeenCalledWith("/admin/payments?status=paid", { scroll: false });
    await userEvent.setup().click(screen.getByRole("button", { name: "All" }));
    expect(route.push).toHaveBeenCalledWith("/admin/payments", { scroll: false });
  });

  it("ignores a status in the address that is not one of the API's", async () => {
    const listAdminPayments = vi.fn(async () => page([payment(1)]));
    stub(listAdminPayments as unknown as Api["listAdminPayments"]);
    route.search = "status=bogus";
    show();
    await screen.findAllByRole("article");
    expect(listAdminPayments).toHaveBeenCalledWith(null, null);
  });

  it("shows a skeleton, then an empty state worded for the filter", async () => {
    stub(async () => page([]));
    route.search = "status=expired";
    show();
    expect(screen.getByRole("status", { name: "Loading payments" })).toBeInTheDocument();
    expect(await screen.findByText("No expired payments")).toBeInTheDocument();
  });

  it("an error says so, and Try again asks again", async () => {
    let calls = 0;
    stub(async () => {
      calls += 1;
      if (calls <= 1) throw apiError(500, "internal_error", "x");
      return page([payment(1)]);
    });
    show();
    expect(await screen.findByText("We couldn’t load the payments")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findAllByRole("article")).toHaveLength(1);
  });

  it("Show more adds the next page; a failed one keeps the list and says so", async () => {
    stub(async (_status, cursor) => {
      if (!cursor) return page([payment(3), payment(2)], 0, "c2");
      if (cursor === "c2") throw apiError(500, "internal_error", "x");
      return page([payment(1)]);
    });
    show();
    await screen.findAllByRole("article");
    expect(screen.getByText("2 payments so far, newest first")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByText("We couldn’t load more payments. Check your connection, then try again.")).toBeInTheDocument();
    expect(screen.getAllByRole("article")).toHaveLength(2);
  });
});

describe("the review queue", () => {
  it("the card at the top shows the count, says nothing can be resolved yet, and jumps to the queue", async () => {
    const listAdminPayments = vi.fn(async () => page([held(1), payment(2)], 3));
    stub(listAdminPayments as unknown as Api["listAdminPayments"]);
    show();
    const card = await screen.findByRole("region", { name: /Needs review: 3/ });
    expect(within(card).getByText(/3 payments are held/)).toBeInTheDocument();
    expect(within(card).getByText(/Resolving a payment is not available yet/)).toBeInTheDocument();
    await userEvent.setup().click(within(card).getByRole("button", { name: "Show the payments to review" }));
    expect(route.push).toHaveBeenCalledWith("/admin/payments?status=needs_review", { scroll: false });
    // The first filter is the queue, with its count.
    expect(screen.getAllByRole("button").find((b) => b.getAttribute("aria-pressed") !== null)?.textContent).toBe("Needs review (3)");
  });

  it("each held row shows the reason, what we expected and what the provider reported", async () => {
    stub(async () => page([held(1)], 1));
    route.search = "status=needs_review";
    show();
    const row = (await screen.findAllByRole("article"))[0];
    expect(within(row).getByText("Needs review")).toBeInTheDocument();
    const why = within(row).getByRole("region", { name: /Why this payment is held/ });
    expect(within(why).getByText("The provider confirmed money, but the amount is not what we expected.")).toBeInTheDocument();
    expect(within(why).getByText("We expected").nextSibling).toHaveTextContent("KES 500");
    expect(within(why).getByText("The provider reported").nextSibling).toHaveTextContent("KES 50 (different)");
    expect(within(why).getByText("Receipt reported").nextSibling).toHaveTextContent("SK9Z8Y7X6W");
    expect(within(why).getByText(/Nothing was unlocked/)).toBeInTheDocument();
  });

  it("every review reason has its own sentence, and a missing amount or receipt is said plainly", async () => {
    expect(reviewWords("amount_mismatch")).toMatch(/amount/);
    expect(reviewWords("missing_receipt")).toMatch(/no receipt/);
    expect(reviewWords("invalid_receipt")).toMatch(/valid format/);
    expect(reviewWords("receipt_reused")).toMatch(/already used/);
    expect(reviewWords(null)).toBe("No reason was given.");
    expect(failureWords("user_cancelled")).toMatch(/cancelled/);
    stub(async () => page([held(1, { review_reason: "missing_receipt", reported_amount_kes: null, reported_receipt: null })], 1));
    show();
    const why = await screen.findByRole("region", { name: /Why this payment is held/ });
    expect(within(why).getByText("The provider reported").nextSibling).toHaveTextContent("No amount");
    expect(within(why).getByText("Receipt reported").nextSibling).toHaveTextContent("None");
  });

  it("with nothing held the card says so and has no jump button", async () => {
    stub(async () => page([payment(1)], 0));
    show();
    expect(await screen.findByText(/No payment is held/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show the payments to review" })).not.toBeInTheDocument();
  });

  it("reads real mock data: the made-up held payment is in the queue", async () => {
    const api = createApi(createMockFetch(createMemoryStore(), Date.now, { aiDelay: 0 }));
    await api.login({ email: "admin@lily.test", password: DEMO_PASSWORD });
    holder.api = api;
    route.push = vi.fn();
    route.search = "status=needs_review";
    show();
    const rows = await screen.findAllByRole("article");
    expect(rows.length).toBeGreaterThan(0);
    expect(within(rows[0]).getByText("The receipt the provider sent was already used by another payment.")).toBeInTheDocument();
  });
});
