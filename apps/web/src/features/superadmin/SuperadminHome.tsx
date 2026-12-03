"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowRight, ChevronDown, ChevronRight, Clock, CreditCard, FileDown, ScrollText, Search, ShieldAlert, TrendingUp } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { RoundBell } from "@/components/admin-shell/HeaderTools";
import { ChatButton } from "@/features/staffchat/ChatButton";
import { useSession } from "@/features/auth/session";
import { api, apiMode } from "@/lib/api";
import {
  auditSentence,
  bucketDays,
  chartable,
  employersSentence,
  firstNameOf,
  greetingFor,
  PAYMENT_STATUS,
  paymentsInPeriod,
  paymentsSentence,
  periodWords,
  PERIODS,
  plural,
  shareRows,
  signupsSentence,
  type Period,
  type SignupScope,
} from "./overview";
import { useAdmins } from "./useAdmins";
import { Bars, button, card, CardTitle, Empty, pill, Segmented, ShareChip, Skeleton, Tiles, WideCard, type Tile } from "./ui";

/** There is no live sign-ups endpoint yet: live mode never asks for one and shows an empty state. */
export const SIGNUPS_AVAILABLE = apiMode === "mock";

const rowLink = "flex min-h-12 items-center gap-3 rounded-ac-row bg-ac-sunken px-4 py-2 transition-colors hover:bg-ac-line focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ac-ink";
const sideLink = "inline-flex min-h-11 items-center text-ac-small font-medium text-ac-brand-ink hover:underline";
const dayFmt = new Intl.DateTimeFormat("en-KE", { day: "numeric", month: "short", timeZone: "UTC" });
const shortDay = (iso: string) => dayFmt.format(new Date(`${iso}T00:00:00Z`));
const dateTime = (iso: string) => new Date(iso).toLocaleString("en-KE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const kes = (n: number) => `KES ${n.toLocaleString("en-KE")}`;

/** The time now, ticking each minute, so the greeting and "expires" stay right if the page is left open. */
function useNow() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const t = window.setInterval(tick, 60_000);
    return () => window.clearInterval(t);
  }, []);
  return now;
}

/* ---- Header row ---------------------------------------------------------------------------------------- */

function SearchField() {
  const router = useRouter();
  const [value, setValue] = useState("");
  return (
    <form
      role="search"
      className="relative min-w-[11rem] flex-1 basis-56 2xl:max-w-xs 2xl:flex-none 2xl:basis-64"
      onSubmit={(e) => {
        e.preventDefault();
        const q = value.trim();
        router.push(q ? `/superadmin/admins?q=${encodeURIComponent(q)}` : "/superadmin/admins");
      }}
    >
      <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-ac-muted" aria-hidden="true" />
      <input
        type="search"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-label="Search admins"
        placeholder="Search admins"
        className={`${pill} w-full pr-4 pl-11 text-ac-body placeholder:text-ac-faint focus:border-ac-brand-ink sm:text-ac-small`}
      />
    </form>
  );
}

function ScopeSelect({ value, onChange }: { value: SignupScope; onChange: (v: SignupScope) => void }) {
  return (
    <span className="relative inline-flex">
      <select aria-label="Show sign-ups for" value={value} onChange={(e) => onChange(e.target.value as SignupScope)} className={`${pill} max-w-[14rem] appearance-none truncate pr-10 pl-4 font-medium`}>
        <option value="all">All sign-ups</option>
        <option value="seekers">Job seekers</option>
        <option value="employers">Employers</option>
      </select>
      <ChevronDown className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-ac-muted" aria-hidden="true" />
    </span>
  );
}

export function PeriodToggle({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  return <Segmented label="Time period" value={value} options={PERIODS.map((p) => ({ value: p.value, label: p.label }))} onChange={onChange} />;
}

/* ---- Data, shared by the page and its printed report ---------------------------------------------------- */

/** Everything the Overview shows, for one period and sign-up scope. `now` is null until the browser has a clock. */
export function useOverviewData(period: Period, scope: SignupScope, now: Date | null) {
  const admins = useAdmins();
  const stats = useQuery({ queryKey: ["superadmin", "stats"], queryFn: () => api.getAdminStats(), staleTime: 30_000, retry: false });
  // Every payment in the period, however many pages that takes (no 1,000 cap).
  const payments = useQuery({
    queryKey: ["superadmin", "payments", period],
    queryFn: () => api.listAdminPaymentsSince(new Date(Date.now() - period * 86_400_000).toISOString()),
    staleTime: 60_000,
    retry: false,
    placeholderData: keepPreviousData,
  });
  const signups = useQuery({ queryKey: ["superadmin", "signups", period], queryFn: () => api.signupsByDay(period), enabled: SIGNUPS_AVAILABLE, staleTime: 60_000, retry: false, placeholderData: (prev) => prev });

  const s = stats.data;
  const adminList = admins.data ?? [];
  const disabledAdmins = adminList.filter((a) => !a.is_active).length;
  const inPeriod = payments.data && now ? paymentsInPeriod(payments.data.items, period, now.getTime()) : null;
  const paymentRows = inPeriod ? shareRows(PAYMENT_STATUS.map((st) => ({ key: st.key, label: st.label, count: inPeriod.filter((p) => p.status === st.key).length }))) : null;

  const tiles: Tile[] = [
    { key: "admins", label: "Admins", value: admins.data ? adminList.length : undefined, note: admins.data ? `${adminList.length - disabledAdmins} active` : undefined, href: "/superadmin/admins" },
    { key: "seekers", label: "Job seekers", value: s?.seekers },
    { key: "approved", label: "Approved employers", value: s?.employers_approved },
    { key: "pending", label: "Employers waiting", value: s?.employers_pending, gold: true, href: "/superadmin/employers" },
    {
      key: "paid",
      label: "Paid payments",
      value: paymentRows ? paymentRows.find((r) => r.key === "paid")?.count : undefined,
      note: `In ${periodWords(period)}`,
      href: "/superadmin/payments",
    },
  ];
  const attention = [
    { key: "employers", label: "Employers waiting for approval", count: s?.employers_pending, href: "/superadmin/employers" },
    { key: "payments", label: "Payments held for review", count: s?.payments_needing_review, href: "/superadmin/payments" },
    { key: "admins", label: "Disabled admins", count: admins.data ? disabledAdmins : undefined, href: "/superadmin/admins" },
  ];
  const ready = !stats.isPending && !admins.isPending && !payments.isPending && (!SIGNUPS_AVAILABLE || !signups.isPending) && now !== null;
  return { admins, stats, payments, signups, tiles, attention, paymentRows, disabledAdmins, ready, loadingFirst: stats.isPending && admins.isPending };
}
export type OverviewData = ReturnType<typeof useOverviewData>;

/* ---- The chart cards, shared by the page and the report ------------------------------------------------- */

export function EmployersCard({ data, still = false }: { data: OverviewData; still?: boolean }) {
  const s = data.stats.data;
  return (
    <WideCard id="employers-title" title="Employers" badge="All employers, as of today">
      {data.stats.isPending ? (
        <Skeleton className="h-40" />
      ) : !s ? (
        <Empty title="We couldn’t load the employer totals" body="Check your connection, then refresh the page." />
      ) : (
        (() => {
          const rows = shareRows([
            { key: "approved", label: "Approved", count: s.employers_approved },
            { key: "pending", label: "Waiting", count: s.employers_pending, tone: "gold" as const },
            { key: "rejected", label: "Rejected", count: s.employers_rejected },
          ]);
          const total = rows.reduce((n, r) => n + r.count, 0);
          return (
            <>
              <Bars rows={rows} caption="Employers by approval status, as of today" still={still} />
              <p className="mt-4 text-ac-small">{employersSentence(s.employers_pending, s.employers_approved, s.employers_rejected)}</p>
              {total > 0 ? <p className="sr-only">Out of {plural(total, "employer", "employers")}.</p> : null}
            </>
          );
        })()
      )}
    </WideCard>
  );
}

export function SignupsCard({ data, period, scope, still = false }: { data: OverviewData; period: Period; scope: SignupScope; still?: boolean }) {
  const { signups } = data;
  const days = signups.data ?? [];
  const seekers = days.reduce((n, d) => n + d.seekers, 0);
  const employers = days.reduce((n, d) => n + d.employers, 0);
  const bars = days.length && chartable(days, scope) ? bucketDays(days, scope) : [];
  const max = Math.max(1, ...bars.map((b) => b.count));
  const grouped = days.length > bars.length;
  return (
    <section aria-labelledby="signups-title" className={card}>
      <CardTitle id="signups-title" icon={TrendingUp} tone="moss" title="Sign-ups" hint={SIGNUPS_AVAILABLE && signups.data ? signupsSentence(seekers, employers, period) : periodWords(period)} />
      {!SIGNUPS_AVAILABLE ? (
        <Empty title="Not available yet" body="The server does not report sign-ups by day yet, so there is nothing to draw." />
      ) : signups.isPending ? (
        <Skeleton className="h-52" />
      ) : signups.isError ? (
        <Empty title="We couldn’t load the sign-ups" body="Check your connection, then refresh the page." />
      ) : (
        <>
          <Bars
            rows={shareRows([
              { key: "seekers", label: "Job seekers", count: seekers },
              { key: "employers", label: "Employers", count: employers },
            ])}
            caption={`Sign-ups in ${periodWords(period)} by kind of account`}
            fetching={signups.isFetching}
            still={still}
          />
          {bars.length === 0 ? (
            <div className="mt-4">
              <Empty title="Not enough days to draw a chart yet" body="Once people have signed up on at least three different days, the daily counts will show here." />
            </div>
          ) : (
            <figure className="mt-5">
              <div
                className="flex h-40 items-end gap-[3px] border-b border-ac-line"
                role="img"
                aria-label={`${bars.reduce((n, b) => n + b.count, 0)} sign-ups in ${periodWords(period)}. Busiest ${grouped ? "week" : "day"}: ${max}.`}
              >
                {bars.map((b) => (
                  <div
                    key={b.from}
                    title={`${b.from === b.to ? shortDay(b.from) : `${shortDay(b.from)} to ${shortDay(b.to)}`}: ${b.count}`}
                    className={`min-w-0 flex-1 rounded-t-ac-item ${b.count === 0 ? "bg-ac-line" : "bg-ac-brand"}`}
                    style={{ height: b.count === 0 ? "2px" : `${Math.max(4, (b.count / max) * 100)}%` }}
                  />
                ))}
              </div>
              <figcaption className="mt-2 flex justify-between text-ac-caption text-ac-muted tabular-nums">
                <span>{shortDay(bars[0].from)}</span>
                <span>
                  {grouped ? "One bar a week" : "One bar a day"} · tallest: {max}
                </span>
                <span>{shortDay(bars[bars.length - 1].to)}</span>
              </figcaption>
            </figure>
          )}
        </>
      )}
    </section>
  );
}

export function PaymentsCard({ data, period, still = false }: { data: OverviewData; period: Period; still?: boolean }) {
  const { payments, paymentRows } = data;
  return (
    <section aria-labelledby="payments-title" className={card}>
      <CardTitle id="payments-title" icon={CreditCard} tone="ember" title="Payments" hint={`Started in ${periodWords(period)}`} />
      {payments.isPending || (!paymentRows && !payments.isError) ? (
        <Skeleton className="h-52" />
      ) : !paymentRows ? (
        <Empty title="We couldn’t load the payments" body="Check your connection, then refresh the page." />
      ) : (
        <>
          <Bars
            rows={paymentRows.map((r) => (r.key === "needs_review" ? { ...r, tone: "gold" as const } : r))}
            caption={`Payments started in ${periodWords(period)} by status`}
            note={(r, i) => (i === 1 ? <ShareChip text="Not paid yet" strong={false} /> : <div className="h-3" />)}
            still={still}
          />
          <p className="mt-4 text-ac-small">{paymentsSentence(paymentRows, period)}</p>
        </>
      )}
    </section>
  );
}

/* ---- The page ------------------------------------------------------------------------------------------ */

/** The superadmin landing page: greeting and tools, five tiles, two wide bar cards, sign-ups, and three working cards. */
export function SuperadminHome() {
  const { user } = useSession();
  const now = useNow();
  const greeting = now ? greetingFor(now) : "Hello";
  const name = firstNameOf(user?.full_name);
  const [period, setPeriod] = useState<Period>(30);
  const [scope, setScope] = useState<SignupScope>("all");

  const data = useOverviewData(period, scope, now);
  const { stats, payments, tiles, attention, loadingFirst } = data;
  const audit = useQuery({ queryKey: ["superadmin", "audit"], queryFn: () => api.recentAudit(6), staleTime: 15_000, retry: false });
  const open = attention.reduce((n, r) => n + (r.count ?? 0), 0);
  const waitingPayments = (payments.data?.items ?? []).filter((p) => p.status === "pending").slice(0, 4);

  return (
    <div className="ac-page-enter mx-auto max-w-[1280px] space-y-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 pb-1">
        <div className="min-w-0 basis-full 2xl:flex-1 2xl:basis-auto">
          <h1 className="ac-serif text-ac-display">
            {greeting}
            {name ? `, ${name}` : ""}
          </h1>
        </div>
        <SearchField />
        <ScopeSelect value={scope} onChange={setScope} />
        <div className="hidden items-center gap-1 lg:flex">
          <ChatButton role="superadmin" />
          <RoundBell />
        </div>
        <Link href={`/superadmin/report?period=${period}&scope=${scope}`} className={button.light}>
          <FileDown className="size-4" aria-hidden="true" /> Download PDF
        </Link>
        <Link href="/superadmin/audit-log" className={button.dark}>
          Audit log <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-ac-small text-ac-muted">The time period changes the paid payments tile, the payments chart and the sign-ups chart.</p>
        <PeriodToggle value={period} onChange={setPeriod} />
      </div>

      {loadingFirst ? (
        <ul aria-label="Loading the numbers" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          {tiles.map((t) => (
            <li key={t.key}>
              <Skeleton className="h-[7.25rem] rounded-ac-tile" />
            </li>
          ))}
        </ul>
      ) : (
        <Tiles tiles={tiles} fetching={stats.isFetching && !stats.isPending} />
      )}

      <EmployersCard data={data} />

      <div className="grid gap-4 xl:grid-cols-2">
        <SignupsCard data={data} period={period} scope={scope} />
        <PaymentsCard data={data} period={period} />
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <section aria-labelledby="attention-title" className={card}>
          <CardTitle id="attention-title" icon={ShieldAlert} tone="ember" title="Needs your attention" hint={loadingFirst ? "Checking…" : open === 0 ? "All clear for now" : `${plural(open, "thing", "things")} waiting`} />
          <ul className="space-y-2">
            {attention.map((r) => (
              <li key={r.key}>
                <Link href={r.href} className={rowLink}>
                  <span className="min-w-0 flex-1 text-ac-small font-medium">{r.label}</span>
                  <span className={`min-w-7 rounded-full px-2 text-center text-ac-small font-semibold tabular-nums ${(r.count ?? 0) > 0 ? "bg-ac-ink text-ac-white" : "bg-ac-surface text-ac-muted"}`}>{r.count ?? "–"}</span>
                  <ChevronRight className="size-4 shrink-0 text-ac-muted" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="upcoming-title" className={card}>
          <CardTitle
            id="upcoming-title"
            icon={Clock}
            tone="gold"
            title="Payments on the way"
            hint="Started, waiting for M-Pesa"
            aside={
              <Link href="/superadmin/payments" className={sideLink}>
                All payments
              </Link>
            }
          />
          {payments.isPending ? (
            <Skeleton className="h-32" />
          ) : payments.isError ? (
            <Empty title="We couldn’t load the payments" body="Check your connection, then refresh the page." />
          ) : waitingPayments.length === 0 ? (
            <Empty title="Nothing on the way" body="Payments an employer has started but not finished will show here." />
          ) : (
            <ul className="space-y-2">
              {waitingPayments.map((p) => {
                const left = Math.max(0, Date.parse(p.expires_at) - (now?.getTime() ?? Date.parse(p.created_at)));
                const span = Math.max(1, Date.parse(p.expires_at) - Date.parse(p.created_at));
                const pct = Math.round((1 - left / span) * 100);
                return (
                  <li key={p.id} className="rounded-ac-row bg-ac-sunken px-4 py-3">
                    <p className="truncate text-ac-small font-semibold">{p.employer_name}</p>
                    <p className="text-ac-caption text-ac-muted">
                      {kes(p.amount_kes)} · {p.target_type === "unlock" ? "Profile unlock" : "Course"} · started {dateTime(p.created_at)}
                    </p>
                    <div className="mt-2 flex items-center gap-3">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ac-surface" aria-hidden="true">
                        <div className="h-full rounded-full bg-ac-ink" style={{ width: `${pct}%` }} />
                      </div>
                      <span className="shrink-0 text-ac-caption text-ac-muted tabular-nums">{left === 0 ? "Time is up" : `Expires ${dateTime(p.expires_at)}`}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section aria-labelledby="activity-title" className={`${card} md:col-span-2 xl:col-span-1`}>
          <CardTitle
            id="activity-title"
            icon={ScrollText}
            tone="sky"
            title="Recent activity"
            hint="Latest changes, newest first"
            aside={
              <Link href="/superadmin/audit-log" className={sideLink}>
                Audit log
              </Link>
            }
          />
          {audit.isPending ? (
            <Skeleton className="h-32" />
          ) : audit.isError ? (
            <Empty title="We couldn’t load the audit log" body="Check your connection, then refresh the page." />
          ) : audit.data.items.length === 0 ? (
            <Empty title="Nothing recorded yet" body="Admin actions will show up here." />
          ) : (
            <ul className="space-y-2">
              {audit.data.items.map((a) => (
                <li key={a.id} className="rounded-ac-row bg-ac-sunken px-4 py-2.5">
                  <p className="text-ac-small [overflow-wrap:anywhere]">{auditSentence(a)}</p>
                  <time dateTime={a.created_at} className="text-ac-caption text-ac-muted">
                    {dateTime(a.created_at)}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
