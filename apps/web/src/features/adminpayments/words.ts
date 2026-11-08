import type { AdminPayment, ReviewReason } from "@/lib/api";

/**
 * The API's filter says `paid`; the employer's own payment route says `succeeded`. Whichever arrives, the
 * admin reads "Paid". Anything unknown is shown as it came, so nothing is hidden.
 */
export const STATUS_WORD: Record<string, string> = {
  paid: "Paid",
  succeeded: "Paid",
  pending: "Pending",
  failed: "Failed",
  expired: "Expired",
  needs_review: "Needs review",
};
export const statusWord = (status: string) => STATUS_WORD[status] ?? status;
export const isHeld = (payment: AdminPayment) => payment.status === "needs_review";

/** What the filter buttons say, in the order they are shown. The first is the queue that needs a person. */
export const FILTERS = [
  { value: "needs_review", label: "Needs review" },
  { value: null, label: "All" },
  { value: "paid", label: "Paid" },
  { value: "pending", label: "Pending" },
  { value: "failed", label: "Failed" },
  { value: "expired", label: "Expired" },
] as const;

export const EMPTY_TEXT: Record<string, { title: string; text: string }> = {
  all: { title: "No payments yet", text: "When an employer pays to unlock a candidate, the payment shows here." },
  needs_review: { title: "Nothing needs review", text: "A payment lands here when the provider confirms money that does not match what we expected." },
  paid: { title: "No paid payments", text: "Payments that went through show here." },
  pending: { title: "No pending payments", text: "Payments still waiting for the employer to approve on their phone show here." },
  failed: { title: "No failed payments", text: "Payments that were cancelled or declined show here." },
  expired: { title: "No expired payments", text: "Payments the employer never approved in time show here." },
};

/** Why a payment is held, in a sentence. */
export const REVIEW_REASON: Record<ReviewReason, string> = {
  amount_mismatch: "The provider confirmed money, but the amount is not what we expected.",
  missing_receipt: "The provider confirmed money but sent no receipt.",
  invalid_receipt: "The provider sent a receipt that is not in a valid format.",
  receipt_reused: "The receipt the provider sent was already used by another payment.",
};
export const reviewWords = (reason: ReviewReason | null) => (reason ? (REVIEW_REASON[reason] ?? reason) : "No reason was given.");

/** The API's failure codes, as words. Unknown ones are shown as they came. */
const FAILURE: Record<string, string> = {
  user_cancelled: "The employer cancelled it on their phone.",
  insufficient_funds: "The phone did not have enough money.",
  timeout: "The employer did not answer in time.",
  failed: "The provider reported a failure.",
  provider_error: "The provider had a problem.",
};
export const failureWords = (code: string | null) => (code ? (FAILURE[code] ?? code) : "");

export const TARGET_WORD: Record<AdminPayment["target_type"], string> = {
  unlock: "Unlock of a candidate’s contact details",
  course: "Course purchase",
};

/** "8 Nov 2026, 14:05" in Nairobi time. */
export function dateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Nairobi" }).format(date).replace(" at ", ", ");
}
