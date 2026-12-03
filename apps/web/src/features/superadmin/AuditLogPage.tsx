"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronLeft, ChevronRight, FileDown, ScrollText, SearchX, UserSearch } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useSession } from "@/features/auth/session";
import { api } from "@/lib/api";
import type { AuditEntry } from "@/lib/api";
import {
  actionInfo,
  AUDIT_ACTIONS,
  AUDIT_PAGE_SIZE,
  auditSentence,
  auditWhat,
  filtersToQuery,
  loadAuditPage,
  NO_FILTERS,
  resolveActor,
  targetLabel,
  type AuditFilters,
  type Person,
} from "./audit";
import { useAdmins } from "./useAdmins";
import { button, card, cardFlat, Empty, field, PageHeader, pill, Skeleton, TonePill, useWide } from "./ui";

export const auditWhen = (iso: string) =>
  new Date(iso).toLocaleString("en-KE", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Everyone who can appear as "who did it": the superadmin, the admins, and every employer. */
export function useAuditPeople(): { people: Person[]; loading: boolean } {
  const { user } = useSession();
  const admins = useAdmins();
  const employers = useQuery({
    queryKey: ["superadmin", "audit-people", "employers"],
    queryFn: async () => {
      const lists = await Promise.all((["pending", "approved", "rejected"] as const).map((s) => api.listApprovals(s)));
      return lists.flatMap((l) => l.items).map((a) => ({ id: a.user_id, email: a.email, full_name: a.full_name }));
    },
    staleTime: 5 * 60_000,
    retry: false,
  });
  const people: Person[] = [
    ...(user ? [{ id: user.id, email: user.email, full_name: user.full_name }] : []),
    ...(admins.data ?? []).map((a) => ({ id: a.id, email: a.email, full_name: a.full_name })),
    ...(employers.data ?? []),
  ];
  return { people, loading: admins.isPending || employers.isPending };
}

/** Filters start from the address bar, so a link (or the report) opens the same view. */
function readFilters(): AuditFilters {
  if (typeof window === "undefined") return NO_FILTERS;
  const q = new URLSearchParams(window.location.search);
  return { action: q.get("action") ?? "", actor: q.get("actor") ?? "", from: q.get("from") ?? "", to: q.get("to") ?? "" };
}

/** An email or address that may wrap after "@" and dots, never in the middle of a word. */
export function Breakable({ text }: { text: string }) {
  const parts = text.split(/(?<=[@.])/);
  return (
    <>
      {parts.map((part, i) => (
        <span key={i}>
          {part}
          {i < parts.length - 1 ? <wbr /> : null}
        </span>
      ))}
    </>
  );
}

/** A row of the table, or a card on phones. Shared with the printed report. */
export function AuditRow({ entry, wide }: { entry: AuditEntry; wide: boolean }) {
  const info = actionInfo(entry.action);
  const what = (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <TonePill tone={info.tone}>{info.label}</TonePill>
      <p className="text-ac-small [overflow-wrap:anywhere]">{wide ? auditWhat(entry) : auditSentence(entry)}</p>
    </div>
  );
  const when = (
    <time dateTime={entry.created_at} className="text-ac-caption whitespace-nowrap text-ac-muted tabular-nums">
      {auditWhen(entry.created_at)}
    </time>
  );
  if (!wide) {
    return (
      <li className="flex flex-col gap-1.5 border-t border-ac-line px-4 py-3 first:border-t-0">
        {when}
        {what}
        <p className="text-ac-caption text-ac-muted [overflow-wrap:anywhere]">
          To: <Breakable text={targetLabel(entry)} />
        </p>
      </li>
    );
  }
  const cell = "px-4 py-3 align-top md:px-5";
  return (
    <tr className="border-t border-ac-line transition-colors first:border-t-0 hover:bg-ac-canvas">
      <td className={cell}>{when}</td>
      <td className={`${cell} text-ac-small [overflow-wrap:break-word]`}>
        <Breakable text={entry.actor_email ?? "System"} />
      </td>
      <td className={cell}>{what}</td>
      <td className={`${cell} text-ac-small text-ac-muted [overflow-wrap:break-word]`}>
        <Breakable text={targetLabel(entry)} />
      </td>
    </tr>
  );
}

export function AuditTableHead({ sticky = true }: { sticky?: boolean }) {
  return (
    <thead className={sticky ? "sticky top-0 z-10 lg:top-ac-topbar" : ""}>
      <tr className="border-y border-ac-line bg-ac-sunken text-ac-caption tracking-wide text-ac-muted uppercase">
        <th scope="col" className="w-40 px-4 py-2.5 font-semibold md:px-5">Time</th>
        <th scope="col" className="w-[22%] px-4 py-2.5 font-semibold md:px-5">Who</th>
        <th scope="col" className="px-4 py-2.5 font-semibold md:px-5">What they did</th>
        <th scope="col" className="w-[22%] px-4 py-2.5 font-semibold md:px-5">Done to</th>
      </tr>
    </thead>
  );
}

const SKELETON_ROWS = 8;

/** The superadmin's audit log: filter by action, person and dates; 50 entries a page, newest first. */
export function AuditLogPage() {
  const wide = useWide();
  const [filters, setFilters] = useState<AuditFilters>(readFilters);
  const [cursors, setCursors] = useState<(string | null)[]>([null]); // the cursor for each page seen so far
  const page = cursors.length - 1;
  const { people, loading: peopleLoading } = useAuditPeople();
  const actor = resolveActor(filters.actor, people);
  const badDates = Boolean(filters.from && filters.to && filters.from > filters.to);
  const waitingForPeople = filters.actor.trim() !== "" && actor.kind !== "one" && peopleLoading;
  const canQuery = !badDates && (actor.kind === "any" || actor.kind === "one");

  const entries = useQuery({
    queryKey: ["superadmin", "audit-log", filters.action, actor.kind === "one" ? actor.id : "", filters.from, filters.to, cursors[page]],
    queryFn: () =>
      loadAuditPage((p) => api.listAudit(p), {
        cursor: cursors[page],
        action: filters.action,
        actor_id: actor.kind === "one" ? actor.id : undefined,
        from: filters.from,
        to: filters.to,
      }),
    enabled: canQuery,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    retry: false,
  });

  // Keep the address bar in step, so the view can be shared or reloaded.
  useEffect(() => {
    const url = `${window.location.pathname}${filtersToQuery(filters)}`;
    window.history.replaceState(window.history.state, "", url);
  }, [filters]);

  function change(next: Partial<AuditFilters>) {
    setFilters((f) => ({ ...f, ...next }));
    setCursors([null]);
  }
  const anyFilter = Object.values(filters).some(Boolean);
  const items = entries.data?.items ?? [];
  const showSkeleton = canQuery && (entries.isPending || (entries.isPlaceholderData && entries.isFetching));
  const first = page * AUDIT_PAGE_SIZE + 1;

  return (
    <div className="ac-page-enter mx-auto flex max-w-[1280px] flex-col gap-4">
      <PageHeader
        title="Audit log"
        lead="Every approval, payment review, application change and admin change, newest first."
        actions={
          <Link href={`/superadmin/audit-log/report${filtersToQuery(filters)}`} className={button.light}>
            <FileDown className="size-4" aria-hidden="true" /> Download PDF
          </Link>
        }
      />

      <datalist id="audit-people">
        {people.map((p) => (
          <option key={p.id} value={p.email}>
            {p.full_name ?? ""}
          </option>
        ))}
      </datalist>
      <section aria-label="Filters" className={`${card} grid grid-cols-2 gap-3 xl:grid-cols-[1fr_1.2fr_auto_auto_auto] xl:items-end`}>
        <label className="col-span-2 flex flex-col gap-1.5 sm:col-span-1">
          <span className="text-ac-caption font-semibold text-ac-muted">Action</span>
          <span className="relative">
            <select value={filters.action} onChange={(e) => change({ action: e.target.value })} className={`${pill} w-full appearance-none pr-10 pl-4`}>
              <option value="">All actions</option>
              {AUDIT_ACTIONS.map((a) => (
                <option key={a.value} value={a.value}>
                  {a.label}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-ac-muted" aria-hidden="true" />
          </span>
        </label>
        <label className="col-span-2 flex flex-col gap-1.5 sm:col-span-1">
          <span className="text-ac-caption font-semibold text-ac-muted">Who did it</span>
          <input
            type="search"
            list="audit-people"
            value={filters.actor}
            onChange={(e) => change({ actor: e.target.value })}
            placeholder="Name or email"
            autoComplete="off"
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-ac-caption font-semibold text-ac-muted">From</span>
          <input type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => change({ from: e.target.value })} className={`${field} min-w-0 px-3 xl:w-44`} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-ac-caption font-semibold text-ac-muted">To</span>
          <input type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => change({ to: e.target.value })} className={`${field} min-w-0 px-3 xl:w-44`} />
        </label>
        <button type="button" className={`${button.quiet} col-span-2 justify-self-start xl:col-span-1`} disabled={!anyFilter} onClick={() => change(NO_FILTERS)}>
          Clear filters
        </button>
        {badDates ? (
          <p role="alert" className="col-span-2 text-ac-small text-ac-danger xl:col-span-5">
            The “From” date is after the “To” date.
          </p>
        ) : null}
      </section>

      <section aria-label="Audit entries" className={cardFlat}>
        {badDates ? (
          <div className="p-4 sm:p-5">
            <Empty icon={SearchX} title="Check the dates" body="Pick a “From” date on or before the “To” date." />
          </div>
        ) : waitingForPeople ? (
          <div className="p-4 sm:p-5">
            <Skeleton className="h-24" />
          </div>
        ) : actor.kind === "none" ? (
          <div className="p-4 sm:p-5">
            <Empty icon={UserSearch} title={`Nobody matches “${filters.actor.trim()}”`} body="Type part of a name or an email, or pick one from the list." />
          </div>
        ) : actor.kind === "many" ? (
          <div className="p-4 sm:p-5">
            <Empty icon={UserSearch} title={`${actor.count} people match “${filters.actor.trim()}”`} body="Type a little more, or pick one email from the list." />
          </div>
        ) : entries.isError ? (
          <div role="alert" className="flex flex-col items-center gap-3 p-6 text-center">
            <p className="text-ac-small font-semibold">We couldn’t load the audit log</p>
            <p className="text-ac-small text-ac-muted">Check your connection, then try again.</p>
            <button type="button" className={button.dark} onClick={() => void entries.refetch()}>
              Try again
            </button>
          </div>
        ) : !showSkeleton && items.length === 0 ? (
          <div className="p-4 sm:p-5">
            {anyFilter ? (
              <Empty icon={SearchX} title="No entries match these filters" body="Try another action, a wider date range, or clear the filters." />
            ) : (
              <Empty icon={ScrollText} title="Nothing recorded yet" body="Approvals, payment reviews and admin changes will show up here." />
            )}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4 pb-3 sm:px-5">
              <p className="text-ac-small text-ac-muted" aria-live="polite">
                {showSkeleton ? "Loading entries…" : `Showing ${first.toLocaleString("en-KE")}–${(first + items.length - 1).toLocaleString("en-KE")}${actor.kind === "one" ? ` · by ${actor.email}` : ""}`}
              </p>
            </div>
            <div className="overflow-clip">
              {wide ? (
                <table className="w-full table-fixed text-left">
                  <caption className="sr-only">Audit log entries, newest first</caption>
                  <AuditTableHead />
                  <tbody aria-busy={showSkeleton}>
                    {showSkeleton
                      ? Array.from({ length: SKELETON_ROWS }, (_, i) => (
                          <tr key={i} data-testid="audit-skeleton" className="border-t border-ac-line first:border-t-0">
                            {[0, 1, 2, 3].map((j) => (
                              <td key={j} className="px-4 py-3.5 md:px-5">
                                <Skeleton className={j === 2 ? "h-5 w-28" : "h-4"} />
                                {j === 2 ? <Skeleton className="mt-2 h-4" /> : null}
                              </td>
                            ))}
                          </tr>
                        ))
                      : items.map((e) => <AuditRow key={e.id} entry={e} wide />)}
                  </tbody>
                </table>
              ) : (
                <ul aria-label="Audit log entries, newest first" aria-busy={showSkeleton} className="border-t border-ac-line">
                  {showSkeleton
                    ? Array.from({ length: SKELETON_ROWS }, (_, i) => (
                        <li key={i} data-testid="audit-skeleton" className="flex flex-col gap-2 border-t border-ac-line px-4 py-3 first:border-t-0">
                          <Skeleton className="h-3 w-1/3" />
                          <Skeleton className="h-4" />
                        </li>
                      ))
                    : items.map((e) => <AuditRow key={e.id} entry={e} wide={false} />)}
                </ul>
              )}
            </div>
          </>
        )}

        {canQuery && !entries.isError && (page > 0 || entries.data?.next) ? (
          <nav aria-label="Pages" className="flex items-center justify-between gap-3 border-t border-ac-line px-4 py-3 sm:px-5">
            <button type="button" className={button.light} disabled={page === 0 || entries.isFetching} onClick={() => setCursors((c) => c.slice(0, -1))}>
              <ChevronLeft className="size-4" aria-hidden="true" /> Newer
            </button>
            <span className="text-ac-caption text-ac-muted tabular-nums">Page {page + 1}</span>
            <button
              type="button"
              className={button.light}
              disabled={!entries.data?.next || entries.isFetching}
              onClick={() => {
                const next = entries.data?.next;
                if (next) setCursors((c) => [...c, next]);
              }}
            >
              Older <ChevronRight className="size-4" aria-hidden="true" />
            </button>
          </nav>
        ) : null}
      </section>
    </div>
  );
}
