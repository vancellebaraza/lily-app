import { describe, expect, it } from "vitest";
import type { AdminPayment, Approval } from "@/lib/api";
import { createApi } from "@/lib/api/client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "@/lib/api/mock";
import { historyEmployers, historyPayments } from "@/lib/api/mockHistory";
import {
  employerCounts,
  filterEmployers,
  filterPayments,
  parseEmployerTab,
  parsePaymentFilter,
  paymentStatus,
  paymentTotals,
  unlocksByEmployer,
} from "./records";

const emp = (n: number, status: Approval["status"], company: string, email: string, created: string): Approval => ({
  user_id: `u${n}`,
  full_name: `Person ${n}`,
  email,
  phone: null as unknown as string,
  status,
  company: { company_name: company, industry: "", size: "", location: "", website: "", description: "" },
  created_at: created,
  decided_at: null,
  reason: null,
});
const pay = (id: string, status: string, over: Partial<AdminPayment> = {}): AdminPayment => ({
  id,
  employer_id: "e1",
  employer_name: "Kijani Fresh Grocers",
  target_type: "unlock",
  target_id: "t",
  amount_kes: 500,
  phone: "*********123",
  status,
  mpesa_receipt: status === "paid" ? `SREF${id}` : null,
  failure_reason: null,
  review_reason: null,
  reported_amount_kes: null,
  reported_receipt: null,
  created_at: "2026-11-01T10:00:00.000Z",
  expires_at: "2026-11-01T10:02:00.000Z",
  paid_at: null,
  last_queried_at: null,
  ...over,
});

describe("employer helpers", () => {
  const list = [
    emp(1, "pending", "Kamau Hardware", "peter@kamau.test", "2026-11-02T00:00:00Z"),
    emp(2, "approved", "Savannah Logistics", "amina@savannah.test", "2026-11-04T00:00:00Z"),
    emp(3, "rejected", "Quick Cash Jobs", "k@yahoo.test", "2026-10-01T00:00:00Z"),
    emp(4, "pending", "Zawadi Bakery", "naomi@gmail.test", "2026-11-05T00:00:00Z"),
  ];
  it("counts every state", () => {
    expect(employerCounts(list)).toEqual({ total: 4, pending: 2, approved: 1, rejected: 1 });
  });
  it("filters by tab and searches company, contact email and name, newest first", () => {
    expect(filterEmployers(list, "pending", "").map((a) => a.user_id)).toEqual(["u4", "u1"]);
    expect(filterEmployers(list, "all", "SAVANNAH").map((a) => a.user_id)).toEqual(["u2"]);
    expect(filterEmployers(list, "all", "yahoo").map((a) => a.user_id)).toEqual(["u3"]);
    expect(filterEmployers(list, "approved", "kamau")).toEqual([]);
    expect(filterEmployers(list, "all", "person 4").map((a) => a.user_id)).toEqual(["u4"]);
  });
  it("counts paid unlocks per employer, not courses or unpaid ones", () => {
    const counts = unlocksByEmployer([pay("1", "paid"), pay("2", "paid"), pay("3", "failed"), pay("4", "paid", { target_type: "course" }), pay("5", "paid", { employer_id: "e2" })]);
    expect(counts.get("e1")).toBe(2);
    expect(counts.get("e2")).toBe(1);
  });
  it("reads the tab from the address safely", () => {
    expect(parseEmployerTab("approved")).toBe("approved");
    expect(parseEmployerTab("nonsense")).toBe("pending");
    expect(parseEmployerTab(undefined)).toBe("pending");
  });
});

describe("payment helpers", () => {
  const items = [
    pay("1", "paid", { amount_kes: 500 }),
    pay("2", "paid", { amount_kes: 2500, employer_name: "Nairobi Data Works" }),
    pay("3", "pending"),
    pay("4", "needs_review", { reported_receipt: "SHELD999" }),
    pay("5", "failed"),
    pay("6", "expired"),
  ];
  it("totals come straight from the data", () => {
    expect(paymentTotals(items)).toEqual({ all: 6, paidKes: 3000, paid: 2, pending: 1, needsReview: 1, failed: 1, expired: 1 });
    expect(paymentTotals([])).toMatchObject({ all: 0, paidKes: 0 });
  });
  it("filters by status and searches employer and M-Pesa references", () => {
    expect(filterPayments(items, "paid", "").map((p) => p.id)).toEqual(["1", "2"]);
    expect(filterPayments(items, "all", "nairobi").map((p) => p.id)).toEqual(["2"]);
    expect(filterPayments(items, "all", "sref1").map((p) => p.id)).toEqual(["1"]);
    expect(filterPayments(items, "all", "sheld").map((p) => p.id)).toEqual(["4"]);
    expect(filterPayments(items, "failed", "nairobi")).toEqual([]);
  });
  it("labels and colours each status, and reads the filter safely", () => {
    expect(paymentStatus("needs_review")).toEqual({ label: "Held for review", tone: "gold" });
    expect(paymentStatus("paid").tone).toBe("ok");
    expect(parsePaymentFilter("expired")).toBe("expired");
    expect(parsePaymentFilter("drop table")).toBe("all");
  });
});

describe("reading every payment", () => {
  it("pages past 1,000 and stops at the start of the period", async () => {
    const now = Date.parse("2026-12-03T12:00:00.000Z");
    const store = createMemoryStore();
    const fetcher = createMockFetch(store, () => now, { seedHistory: true });
    const api = createApi(fetcher);
    await api.login({ email: "superadmin@lily.test", password: DEMO_PASSWORD });

    const all = await api.listAdminPaymentsSince(null);
    expect(all.items.length).toBeGreaterThan(1000);
    expect(all.pages).toBe(Math.ceil(all.items.length / 100));
    expect(new Set(all.items.map((p) => p.id)).size).toBe(all.items.length);

    const since = new Date(now - 30 * 86_400_000).toISOString();
    const month = await api.listAdminPaymentsSince(since);
    expect(month.items.length).toBeGreaterThan(0);
    expect(month.items.every((p) => p.created_at >= since)).toBe(true);
    expect(month.items.length).toBe(all.items.filter((p) => p.created_at >= since).length);
    expect(month.pages).toBeLessThan(all.pages);
  });

  it("does not loop forever if the server repeats a cursor", async () => {
    let calls = 0;
    const fetcher = async () => {
      calls++;
      return new Response(JSON.stringify({ items: [pay(String(calls), "paid")], next_cursor: "same", needs_review_count: 0 }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const api = createApi(fetcher as unknown as Parameters<typeof createApi>[0]);
    const out = await api.listAdminPaymentsSince(null);
    expect(calls).toBe(2);
    expect(out.items).toHaveLength(2);
  });

  it("the demo history is the same every time, and covers every state", () => {
    const people = historyEmployers();
    expect(people.map((e) => e.status)).toEqual(expect.arrayContaining(["pending", "approved", "rejected"]));
    const a = historyPayments(Date.parse("2026-12-03T12:00:00Z"), [{ id: "e", name: "E" }]);
    const b = historyPayments(Date.parse("2026-12-03T12:00:00Z"), [{ id: "e", name: "E" }]);
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(1000);
    expect(new Set(a.map((p) => p.status))).toEqual(new Set(["paid", "pending", "needs_review", "failed", "expired"]));
  });
});

describe("the mock matches the backend's access rules", () => {
  it("a superadmin may approve and reject employers, but not settle a held payment", async () => {
    const fetcher = createMockFetch(createMemoryStore());
    const api = createApi(fetcher);
    await api.login({ email: "superadmin@lily.test", password: DEMO_PASSWORD });
    await expect(api.approveEmployer("00000000-0000-4000-8000-000000000022")).resolves.toMatchObject({ status: "approved" });
    await expect(api.rejectEmployer("00000000-0000-4000-8000-000000000021", "No registration details.")).resolves.toMatchObject({ status: "rejected", reason: "No registration details." });
    const held = (await api.listAdminPayments("needs_review")).items[0];
    const resolve = await fetcher(`/api/admin/payments/${held.id}/resolve`, {
      method: "POST",
      headers: { "content-type": "application/json", "X-CSRF-Token": "mock-csrf-00000000-0000-4000-8000-000000000004" },
      body: JSON.stringify({ action: "confirm", note: "Checked the statement." }),
    });
    expect(resolve.status).toBe(403);
    expect(await resolve.json()).toMatchObject({ error: { code: "forbidden" } });
  });
});
