"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { ApiError, ADMIN_PAYMENT_FILTERS } from "@/lib/api";
import type { AdminPayment, AdminPaymentFilter } from "@/lib/api";
import { formatKes } from "@/lib/format";
import { dateTime, EMPTY_TEXT, failureWords, FILTERS, isHeld, reviewWords, statusWord, TARGET_WORD } from "./words";
import { useAdminPayments } from "./useAdminPayments";

const look: Record<string, string> = {
  paid: "bg-success-tint text-success",
  succeeded: "bg-success-tint text-success",
  pending: "bg-accent-tint text-accent-strong",
  failed: "bg-danger-tint text-danger",
  expired: "bg-hairline text-ink",
  needs_review: "bg-admin-warn-tint text-admin-warn",
};

/** The status as a word in a pill: never only a colour. */
export function PaymentStatusPill({ status }: { status: string }) {
  return <span className={`inline-flex shrink-0 items-center rounded-pill px-2.5 py-0.5 text-[0.8125rem] font-semibold ${look[status] ?? "bg-hairline text-ink"}`}>{statusWord(status)}</span>;
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5 py-2 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
      <dt className="text-small font-semibold text-ink-soft">{label}</dt>
      <dd className="min-w-0 [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** What is held and why: the reason, what we expected, and what the provider reported. Nothing here can be acted on. */
function ReviewBlock({ payment }: { payment: AdminPayment }) {
  return (
    <section aria-label={`Why this payment is held: ${payment.employer_name || "payment"}`} className="flex flex-col gap-1 rounded-control border-2 border-admin-warn bg-admin-warn-tint p-4">
      <p className="font-semibold">{reviewWords(payment.review_reason)}</p>
      <dl className="divide-y divide-hairline">
        <Fact label="We expected">{formatKes(payment.amount_kes)}</Fact>
        <Fact label="The provider reported">
          {payment.reported_amount_kes === null ? "No amount" : formatKes(payment.reported_amount_kes)}
          {payment.reported_amount_kes !== null && payment.reported_amount_kes !== payment.amount_kes ? <span className="font-semibold"> (different)</span> : null}
        </Fact>
        <Fact label="Receipt reported">{payment.reported_receipt ?? "None"}</Fact>
      </dl>
      <p className="text-small text-ink-soft">Nothing was unlocked. The employer was told we are checking the payment.</p>
    </section>
  );
}

function PaymentRow({ payment }: { payment: AdminPayment }) {
  const titleId = `payment-${payment.id}`;
  return (
    <li>
      <article aria-labelledby={titleId} className="flex flex-col gap-3 rounded-card-lg border border-card-edge bg-surface p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 id={titleId} dir="auto" className="text-lead font-semibold [overflow-wrap:anywhere]">
              {payment.employer_name.trim() || "Employer name not given"}
            </h3>
            <p className="text-small text-ink-soft">{TARGET_WORD[payment.target_type] ?? payment.target_type}</p>
          </div>
          <PaymentStatusPill status={payment.status} />
        </div>

        <dl className="divide-y divide-hairline">
          <Fact label="Amount">{formatKes(payment.amount_kes)}</Fact>
          <Fact label="Phone">{payment.phone}</Fact>
          <Fact label="Started">{dateTime(payment.created_at)}</Fact>
          {payment.paid_at ? <Fact label="Paid">{dateTime(payment.paid_at)}</Fact> : null}
          {payment.mpesa_receipt ? <Fact label="Receipt">{payment.mpesa_receipt}</Fact> : null}
          {payment.failure_reason ? <Fact label="What happened">{failureWords(payment.failure_reason)}</Fact> : null}
        </dl>

        {isHeld(payment) ? <ReviewBlock payment={payment} /> : null}
      </article>
    </li>
  );
}

function ListSkeleton() {
  return (
    <div role="status" aria-label="Loading payments" className="flex flex-col gap-4">
      <span className="sr-only">Loading payments…</span>
      {[0, 1, 2].map((n) => (
        <div key={n} aria-hidden="true" className="shell-skeleton h-44 rounded-card-lg bg-hairline" />
      ))}
    </div>
  );
}

function describeError(error: unknown): string {
  if (error instanceof ApiError && error.status === 429) return error.retryAfter ? `Too many requests. Please wait ${error.retryAfter} seconds and try again.` : "Too many requests. Please wait a moment and try again.";
  if (error instanceof ApiError && error.status === 403) return error.message;
  return "Check your connection, then try again.";
}

/**
 * Every payment, newest first, with the ones held for a person first in the filters and counted in a card at
 * the top. Read only: the backend has no route to resolve a held payment, so there is no button for it.
 */
export function PaymentsPage() {
  const router = useRouter();
  const pathname = usePathname();
  const raw = useSearchParams().get("status");
  const status: AdminPaymentFilter | null = (ADMIN_PAYMENT_FILTERS as readonly string[]).includes(raw ?? "") ? (raw as AdminPaymentFilter) : null;
  const list = useAdminPayments(status);
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  // The total held is on every page, whatever the filter, so the card stays right on any tab.
  const held = list.data?.pages[0]?.needs_review_count;

  const choose = (next: AdminPaymentFilter | null) => router.push(next ? `${pathname}?status=${next}` : pathname, { scroll: false });
  const emptyKey = status ?? "all";

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display font-semibold">Payments</h1>
        <p className="text-ink-soft">Every payment employers have made through Apptitude, newest first.</p>
      </header>

      <section aria-labelledby="review-title" className={`flex flex-col gap-2 rounded-card-lg border p-5 ${held ? "border-admin-warn bg-admin-warn-tint" : "border-card-edge bg-surface"}`}>
        <h2 id="review-title" className="text-lead font-semibold">
          Needs review{held === undefined ? "" : `: ${held}`}
        </h2>
        <p>
          {held === undefined
            ? "Counting the payments held for a person…"
            : held === 0
              ? "No payment is held. Every confirmed payment matched what we expected."
              : `${held} ${held === 1 ? "payment is" : "payments are"} held because the money the provider confirmed does not match what we expected. Nothing was unlocked for them.`}
        </p>
        <p className="text-small text-ink-soft">Resolving a payment is not available yet. A held payment stays held until it can be resolved; this page only shows it.</p>
        {held !== undefined && held > 0 && status !== "needs_review" ? (
          <Button className="self-start" variant="secondary" onClick={() => choose("needs_review")}>
            Show the payments to review
          </Button>
        ) : null}
      </section>

      <div role="group" aria-label="Show payments that are" className="flex flex-wrap gap-1 self-start rounded-card-lg bg-surface p-1 shadow-round">
        {FILTERS.map((filter) => (
          <button
            key={filter.label}
            type="button"
            aria-pressed={status === filter.value}
            onClick={() => choose(filter.value)}
            className={`press min-h-touch rounded-pill px-4 font-semibold transition-colors duration-(--motion-duration) ease-press ${
              status === filter.value ? "bg-accent text-on-accent" : "text-ink-soft hover:bg-canvas"
            }`}
          >
            {filter.label}
            {filter.value === "needs_review" && held ? <span> ({held})</span> : null}
          </button>
        ))}
      </div>

      <section aria-labelledby="list-title" className="flex max-w-3xl flex-col gap-4">
        <h2 id="list-title" className="sr-only">
          Payments
        </h2>
        {list.isPending ? (
          <ListSkeleton />
        ) : list.isError && !list.data ? (
          <div role="alert" className="flex flex-col items-start gap-3 rounded-card-lg border border-card-edge bg-surface p-5">
            <p className="font-semibold">We couldn’t load the payments</p>
            <p className="text-ink-soft">{describeError(list.error)}</p>
            <Button onClick={() => void list.refetch()}>Try again</Button>
          </div>
        ) : items.length === 0 ? (
          <div role="status" className="flex flex-col gap-1 rounded-card-lg border border-card-edge bg-surface p-5">
            <p className="font-semibold">{EMPTY_TEXT[emptyKey].title}</p>
            <p className="text-ink-soft">{EMPTY_TEXT[emptyKey].text}</p>
          </div>
        ) : (
          <>
            <p role="status" className="text-small text-ink-soft">
              {items.length} {items.length === 1 ? "payment" : "payments"}
              {list.hasNextPage ? " so far" : ""}, newest first
            </p>
            <ul className="flex flex-col gap-4">
              {items.map((payment) => (
                <PaymentRow key={payment.id} payment={payment} />
              ))}
            </ul>
            {list.hasNextPage ? (
              <Button variant="secondary" size="lg" className="self-center" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
                Show more
              </Button>
            ) : null}
            {list.isFetchNextPageError ? (
              <p role="alert" className="text-center text-danger">
                We couldn’t load more payments. Check your connection, then try again.
              </p>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}
