"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronLeft, ChevronRight, CreditCard, FileDown, Search, SearchX, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { AdminPayment } from "@/lib/api";
import { Breakable } from "./AuditLogPage";
import { parsePeriod, PAYMENT_STATUS, periodWords, PERIODS, plural, type Period } from "./overview";
import { FAILURE_WORDS, filterPayments, kes, PAGE, parsePaymentFilter, paymentStatus, paymentTotals, periodStart, REVIEW_WORDS, type PaymentFilter } from "./records";
import { button, cardFlat, Empty, field, Modal, PageHeader, pill, Segmented, Skeleton, Tiles, TonePill, useWide, type Tile } from "./ui";

export const payWhen = (iso: string) => new Date(iso).toLocaleString("en-KE", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Every payment in the period: page after page until the period starts, never stopping at 1,000. */
export function usePeriodPayments(period: Period) {
  return useQuery({
    queryKey: ["superadmin", "payments", period],
    queryFn: () => api.listAdminPaymentsSince(periodStart(period, Date.now())),
    staleTime: 60_000,
    retry: false,
    placeholderData: keepPreviousData,
  });
}

export function paymentTiles(items: AdminPayment[] | undefined, period: Period): Tile[] {
  const t = items ? paymentTotals(items) : null;
  return [
    { key: "paidKes", label: "Paid in total", value: t?.paidKes, note: t ? `KES, ${periodWords(period)}` : undefined },
    { key: "paid", label: "Paid", value: t?.paid, note: t ? `of ${plural(t.all, "payment", "payments")}` : undefined },
    { key: "pending", label: "Waiting for M-Pesa", value: t?.pending },
    { key: "review", label: "Held for review", value: t?.needsReview, gold: (t?.needsReview ?? 0) > 0, note: "An admin decides" },
    { key: "failed", label: "Failed", value: t?.failed, note: t ? `${t.expired.toLocaleString("en-KE")} more expired` : undefined },
  ];
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[9rem_minmax(0,1fr)] gap-3 border-t border-ac-line py-2.5 first:border-t-0">
      <dt className="text-ac-small text-ac-muted">{label}</dt>
      <dd className="text-ac-small [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** Everything the API says about one payment. Read only: a superadmin can't settle a held payment. */
function PaymentPanel({ p, onClose }: { p: AdminPayment; onClose: () => void }) {
  const st = paymentStatus(p.status);
  return (
    <section aria-labelledby="payment-title" className="flex flex-col gap-5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-ac-caption text-ac-muted">{p.employer_name || "Unnamed employer"}</p>
          <h2 id="payment-title" className="ac-serif text-ac-display leading-tight tabular-nums">
            {kes(p.amount_kes)}
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <TonePill tone={st.tone}>{st.label}</TonePill>
            <span className="text-ac-caption text-ac-muted">{p.target_type === "unlock" ? "Contact unlock" : "Short course"}</span>
          </div>
        </div>
        <button type="button" aria-label="Close" onClick={onClose} className="grid size-11 shrink-0 place-items-center rounded-full text-ac-muted hover:bg-ac-sunken hover:text-ac-ink">
          <X className="size-5" aria-hidden="true" />
        </button>
      </div>

      {p.status === "needs_review" ? (
        <p className="rounded-ac-row bg-ac-gold-soft p-3 text-ac-small text-ac-ink">
          Held for review: {p.review_reason ? REVIEW_WORDS[p.review_reason] ?? p.review_reason : "a person needs to check it"}. Admins settle held payments; the superadmin view is read only.
        </p>
      ) : null}
      {p.money_may_need_returning ? <p className="rounded-ac-row bg-ac-danger-soft p-3 text-ac-small text-ac-danger">This payment was rejected after M-Pesa took the money. It may need to be returned by hand.</p> : null}

      <dl>
        <Fact label="M-Pesa reference">{p.mpesa_receipt ?? "None yet"}</Fact>
        <Fact label="Started">{payWhen(p.created_at)}</Fact>
        {p.paid_at ? <Fact label="Paid">{payWhen(p.paid_at)}</Fact> : null}
        {p.status === "pending" ? <Fact label="Expires">{payWhen(p.expires_at)}</Fact> : null}
        <Fact label="Phone">{p.phone}</Fact>
        {p.failure_reason ? <Fact label="Why it failed">{FAILURE_WORDS[p.failure_reason] ?? p.failure_reason}</Fact> : null}
        {p.reported_amount_kes !== null ? <Fact label="M-Pesa reported">{kes(p.reported_amount_kes)}</Fact> : null}
        {p.reported_receipt ? <Fact label="Reported reference">{p.reported_receipt}</Fact> : null}
        {p.reported_phone ? <Fact label="Paid from">{p.reported_phone}</Fact> : null}
        {p.last_queried_at ? <Fact label="Last checked">{payWhen(p.last_queried_at)}</Fact> : null}
        {p.resolution ? (
          <Fact label="Settled">
            {p.resolution === "confirmed" ? "Confirmed" : "Rejected"}
            {p.resolved_by_name ? ` by ${p.resolved_by_name}` : ""}
            {p.resolved_at ? `, ${payWhen(p.resolved_at)}` : ""}
            {p.resolution_note ? <span className="mt-1 block text-ac-muted">“{p.resolution_note}”</span> : null}
          </Fact>
        ) : null}
        <Fact label="Payment ID">
          <span className="font-mono text-ac-caption">
            <Breakable text={p.id} />
          </span>
        </Fact>
      </dl>
    </section>
  );
}

/** A row in the table, or a card on phones. Shared with the printed report. */
export function PaymentRow({ p, wide, onOpen, compact = false }: { p: AdminPayment; wide: boolean; onOpen?: () => void; compact?: boolean }) {
  const st = paymentStatus(p.status);
  const open = onOpen
    ? {
        onClick: onOpen,
        onKeyDown: (e: React.KeyboardEvent) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onOpen();
          }
        },
        tabIndex: 0,
        "aria-label": `${p.employer_name}, ${kes(p.amount_kes)}, ${st.label}, ${payWhen(p.created_at)}. Open details`,
      }
    : {};
  const hover = onOpen ? "cursor-pointer hover:bg-ac-canvas focus-visible:bg-ac-canvas focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ac-ink" : "";
  if (!wide) {
    return (
      <li className={`flex items-start justify-between gap-3 border-t border-ac-line px-4 py-3 transition-colors first:border-t-0 ${hover}`} {...open}>
        <div className="min-w-0">
          <p className="truncate text-ac-small font-semibold">{p.employer_name}</p>
          <p className="text-ac-caption text-ac-muted tabular-nums">{payWhen(p.created_at)}</p>
          <p className="truncate font-mono text-ac-caption text-ac-muted">{p.mpesa_receipt ?? "No reference"}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <span className="text-ac-small font-semibold tabular-nums">{kes(p.amount_kes)}</span>
          <TonePill tone={st.tone}>{st.label}</TonePill>
        </div>
      </li>
    );
  }
  const cell = compact ? "px-3 py-2.5 align-middle" : "px-4 py-3 align-middle md:px-5";
  return (
    <tr className={`border-t border-ac-line transition-colors first:border-t-0 ${hover}`} {...open}>
      <td className={`${cell} text-ac-small whitespace-nowrap text-ac-muted tabular-nums`}>{payWhen(p.created_at)}</td>
      <td className={`${cell} text-ac-small`}>
        <p className="truncate font-medium">{p.employer_name}</p>
        <p className="text-ac-caption text-ac-muted">{p.target_type === "unlock" ? "Contact unlock" : "Short course"}</p>
      </td>
      <td className={`${cell} text-right text-ac-small font-semibold whitespace-nowrap tabular-nums`}>{kes(p.amount_kes)}</td>
      <td className={`${cell} truncate font-mono text-ac-caption text-ac-muted`}>{p.mpesa_receipt ?? "—"}</td>
      <td className={cell}>
        <TonePill tone={st.tone}>{st.label}</TonePill>
      </td>
    </tr>
  );
}

export function PaymentTableHead({ sticky = true, compact = false }: { sticky?: boolean; compact?: boolean }) {
  const w = compact ? { date: "w-36", amount: "w-28", ref: "w-28", status: "w-40" } : { date: "w-44", amount: "w-32", ref: "w-36", status: "w-40" };
  return (
    <thead className={sticky ? "sticky top-0 z-10 lg:top-ac-topbar" : ""}>
      <tr className="border-y border-ac-line bg-ac-sunken text-ac-caption tracking-wide text-ac-muted uppercase">
        <th scope="col" className={`${w.date} px-4 py-2.5 font-semibold md:px-5`}>Date</th>
        <th scope="col" className="px-4 py-2.5 font-semibold md:px-5">Employer</th>
        <th scope="col" className={`${w.amount} px-4 py-2.5 text-right font-semibold md:px-5`}>Amount</th>
        <th scope="col" className={`${w.ref} px-4 py-2.5 font-semibold md:px-5`}>M-Pesa ref.</th>
        <th scope="col" className={`${w.status} px-4 py-2.5 font-semibold md:px-5`}>Status</th>
      </tr>
    </thead>
  );
}

function readStart() {
  if (typeof window === "undefined") return { period: 30 as Period, status: "all" as PaymentFilter, q: "" };
  const s = new URLSearchParams(window.location.search);
  return { period: parsePeriod(s.get("period") ?? undefined), status: parsePaymentFilter(s.get("status") ?? undefined), q: s.get("q") ?? "" };
}

/** The superadmin's payments, read only: totals for the period, a status filter and search, the list, and details. */
export function PaymentsPage() {
  const wide = useWide();
  const [start] = useState(readStart);
  const [period, setPeriod] = useState<Period>(start.period);
  const [status, setStatus] = useState<PaymentFilter>(start.status);
  const [query, setQuery] = useState(start.q);
  const [page, setPage] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const payments = usePeriodPayments(period);
  const items = payments.data?.items;
  const rows = items ? filterPayments(items, status, query) : [];
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const at = Math.min(page, pages - 1);
  const shown = rows.slice(at * PAGE, at * PAGE + PAGE);
  const open = openId ? (items?.find((p) => p.id === openId) ?? null) : null;
  const switching = payments.isPlaceholderData && payments.isFetching;

  const search = new URLSearchParams({ period: String(period), ...(status !== "all" ? { status } : {}), ...(query.trim() ? { q: query.trim() } : {}) }).toString();
  useEffect(() => {
    window.history.replaceState(window.history.state, "", `${window.location.pathname}?${search}`);
  }, [search]);

  return (
    <div className="ac-page-enter mx-auto flex max-w-[1280px] flex-col gap-4">
      <PageHeader
        title="Payments"
        lead="Every M-Pesa payment employers started. Read only: admins settle held payments."
        actions={
          <Link href={`/superadmin/payments/report?${search}`} className={button.light}>
            <FileDown className="size-4" aria-hidden="true" /> Download PDF
          </Link>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-ac-small text-ac-muted">
          {items && !switching ? `${plural(items.length, "payment", "payments")} started in ${periodWords(period)}.` : "Counting the payments…"}
        </p>
        <Segmented<Period>
          label="Time period"
          value={period}
          onChange={(p) => {
            setPeriod(p);
            setPage(0);
          }}
          options={PERIODS.map((p) => ({ value: p.value, label: p.label }))}
        />
      </div>

      {payments.isPending ? (
        <ul aria-label="Loading the numbers" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          {[0, 1, 2, 3, 4].map((n) => (
            <li key={n}>
              <Skeleton className="h-[7.25rem] rounded-ac-tile" />
            </li>
          ))}
        </ul>
      ) : (
        <Tiles tiles={paymentTiles(items, period)} fetching={switching} label="Payment totals" />
      )}

      <section aria-label="Payment list" className={cardFlat}>
        <div className="flex flex-wrap items-center gap-3 p-4 sm:p-5">
          <span className="relative inline-flex">
            <select
              aria-label="Status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(0);
              }}
              className={`${pill} appearance-none pr-10 pl-4 font-medium`}
            >
              <option value="all">All statuses</option>
              {PAYMENT_STATUS.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-ac-muted" aria-hidden="true" />
          </span>
          <div role="search" className="relative min-w-[12rem] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-ac-muted" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(0);
              }}
              aria-label="Search payments by employer or M-Pesa reference"
              placeholder="Employer or M-Pesa reference"
              className={`${field} pl-11`}
            />
          </div>
        </div>

        {payments.isPending || switching ? (
          <div role="status" aria-label="Loading payments" className="flex flex-col gap-2 px-4 pb-4 sm:px-5 sm:pb-5">
            <span className="sr-only">Loading payments…</span>
            {Array.from({ length: 8 }, (_, n) => (
              <Skeleton key={n} className="h-12" />
            ))}
          </div>
        ) : payments.isError ? (
          <div role="alert" className="flex flex-col items-center gap-3 px-4 pb-6 text-center">
            <p className="text-ac-small font-semibold">We couldn’t load the payments</p>
            <p className="text-ac-small text-ac-muted">Check your connection, then try again.</p>
            <button type="button" className={button.dark} onClick={() => void payments.refetch()}>
              Try again
            </button>
          </div>
        ) : rows.length === 0 ? (
          <div className="px-4 pb-4 sm:px-5 sm:pb-5">
            {query.trim() || status !== "all" ? (
              <Empty icon={SearchX} title="No payments match" body="Try another status, a longer period, or clear the search." />
            ) : (
              <Empty icon={CreditCard} title={`No payments in ${periodWords(period)}`} body="Payments employers start will show here." />
            )}
          </div>
        ) : (
          <>
            <p className="px-4 pb-3 text-ac-small text-ac-muted sm:px-5" aria-live="polite">
              Showing {(at * PAGE + 1).toLocaleString("en-KE")}–{(at * PAGE + shown.length).toLocaleString("en-KE")} of {rows.length.toLocaleString("en-KE")}
            </p>
            {wide ? (
              <table className="w-full table-fixed text-left">
                <caption className="sr-only">Payments, newest first</caption>
                <PaymentTableHead />
                <tbody>
                  {shown.map((p) => (
                    <PaymentRow key={p.id} p={p} wide onOpen={() => setOpenId(p.id)} />
                  ))}
                </tbody>
              </table>
            ) : (
              <ul aria-label="Payments, newest first" className="border-t border-ac-line">
                {shown.map((p) => (
                  <PaymentRow key={p.id} p={p} wide={false} onOpen={() => setOpenId(p.id)} />
                ))}
              </ul>
            )}
            {pages > 1 ? (
              <nav aria-label="Pages" className="flex items-center justify-between gap-3 border-t border-ac-line px-4 py-3 sm:px-5">
                <button type="button" className={button.light} disabled={at === 0} onClick={() => setPage(at - 1)}>
                  <ChevronLeft className="size-4" aria-hidden="true" /> Newer
                </button>
                <span className="text-ac-caption text-ac-muted tabular-nums">
                  Page {at + 1} of {pages}
                </span>
                <button type="button" className={button.light} disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>
                  Older <ChevronRight className="size-4" aria-hidden="true" />
                </button>
              </nav>
            ) : null}
          </>
        )}
      </section>

      {open ? (
        <Modal labelledBy="payment-title" side onClose={() => setOpenId(null)}>
          <PaymentPanel p={open} onClose={() => setOpenId(null)} />
        </Modal>
      ) : null}
    </div>
  );
}
