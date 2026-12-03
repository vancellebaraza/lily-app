import type { AdminPayment, Approval, Decision } from "@/lib/api";
import type { ActionTone } from "./audit";
import { PAYMENT_STATUS, type Period } from "./overview";

/* ---- Employers ----------------------------------------------------------------------------------------- */

export type EmployerTab = Decision | "all";
export const EMPLOYER_TABS: { value: EmployerTab; label: string }[] = [
  { value: "pending", label: "Waiting" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
  { value: "all", label: "All" },
];
export const EMPLOYER_STATUS: Record<Decision, { label: string; tone: ActionTone }> = {
  pending: { label: "Waiting", tone: "gold" },
  approved: { label: "Approved", tone: "ok" },
  rejected: { label: "Rejected", tone: "danger" },
};

/** The tab and the search (company name, contact name or email), newest sign-up first. */
export function filterEmployers(list: Approval[], tab: EmployerTab, query: string): Approval[] {
  const q = query.trim().toLowerCase();
  return list
    .filter((a) => tab === "all" || a.status === tab)
    .filter((a) => !q || a.company.company_name.toLowerCase().includes(q) || (a.email ?? "").toLowerCase().includes(q) || a.full_name.toLowerCase().includes(q))
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || a.user_id.localeCompare(b.user_id));
}

export function employerCounts(list: Approval[]) {
  return {
    total: list.length,
    pending: list.filter((a) => a.status === "pending").length,
    approved: list.filter((a) => a.status === "approved").length,
    rejected: list.filter((a) => a.status === "rejected").length,
  };
}

/** Paid contact unlocks per employer, counted from the payments list. */
export function unlocksByEmployer(payments: AdminPayment[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of payments) if (p.status === "paid" && p.target_type === "unlock") out.set(p.employer_id, (out.get(p.employer_id) ?? 0) + 1);
  return out;
}

export const REJECT_REASON_MAX = 500;

export function parseEmployerTab(value: string | undefined): EmployerTab {
  return EMPLOYER_TABS.some((t) => t.value === value) ? (value as EmployerTab) : "pending";
}

/* ---- Payments ------------------------------------------------------------------------------------------ */

const PAYMENT_TONES: Record<string, ActionTone> = { paid: "ok", pending: "brand", needs_review: "gold", failed: "danger", expired: "neutral" };

export function paymentStatus(status: string): { label: string; tone: ActionTone } {
  return { label: PAYMENT_STATUS.find((s) => s.key === status)?.label ?? status, tone: PAYMENT_TONES[status] ?? "neutral" };
}

export type PaymentFilter = "all" | (typeof PAYMENT_STATUS)[number]["key"];
export function parsePaymentFilter(value: string | undefined): PaymentFilter {
  return value && PAYMENT_STATUS.some((s) => s.key === value) ? value : "all";
}

export const FAILURE_WORDS: Record<string, string> = {
  user_cancelled: "The payer cancelled on their phone",
  insufficient_funds: "Not enough money in M-Pesa",
  timeout: "The payer did not answer in time",
  failed: "M-Pesa said it failed",
  provider_error: "M-Pesa had a fault",
  rejected_by_admin: "Rejected by an admin",
};
export const REVIEW_WORDS: Record<string, string> = {
  amount_mismatch: "M-Pesa reported a different amount",
  missing_receipt: "M-Pesa sent no receipt number",
  invalid_receipt: "The receipt number does not look right",
  receipt_reused: "The receipt was already used for another payment",
};

export const kes = (n: number) => `KES ${n.toLocaleString("en-KE")}`;

/** The totals the tiles show, counted from the payments given (nothing estimated). */
export function paymentTotals(items: AdminPayment[]) {
  const count = (s: string) => items.filter((p) => p.status === s).length;
  return {
    all: items.length,
    paidKes: items.filter((p) => p.status === "paid").reduce((n, p) => n + p.amount_kes, 0),
    paid: count("paid"),
    pending: count("pending"),
    needsReview: count("needs_review"),
    failed: count("failed"),
    expired: count("expired"),
  };
}

/** The status filter and the search: employer name, or an M-Pesa reference (the receipt or the one reported). */
export function filterPayments(items: AdminPayment[], status: PaymentFilter, query: string): AdminPayment[] {
  const q = query.trim().toLowerCase();
  return items
    .filter((p) => status === "all" || p.status === status)
    .filter((p) => !q || p.employer_name.toLowerCase().includes(q) || (p.mpesa_receipt ?? "").toLowerCase().includes(q) || (p.reported_receipt ?? "").toLowerCase().includes(q));
}

/** The first moment of the period, as the API's time format. */
export const periodStart = (period: Period, now: number) => new Date(now - period * 86_400_000).toISOString();

export const PAGE = 50;
