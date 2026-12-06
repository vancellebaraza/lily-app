"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, ExternalLink, FileDown, Search, SearchX, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useToast } from "@/components/ui/Toast";
import { companyName, useApprovals, useDecision } from "@/features/admin/useAdmin";
import { api, ApiError } from "@/lib/api";
import type { Approval } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { Breakable } from "./AuditLogPage";
import { EMPLOYER_STATUS, EMPLOYER_TABS, employerCounts, filterEmployers, parseEmployerTab, REJECT_REASON_MAX, unlocksByEmployer, type EmployerTab } from "./records";
import { button, cardFlat, Empty, field, Initials, Modal, PageHeader, Segmented, Skeleton, Tiles, TonePill, useWide, type Tile } from "./ui";

const when = (iso: string) => new Date(iso).toLocaleString("en-KE", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Every employer, whatever the status: the three approval lists the API has, side by side. */
export function useEmployerList() {
  const pending = useApprovals("pending");
  const approved = useApprovals("approved");
  const rejected = useApprovals("rejected");
  const lists = [pending, approved, rejected];
  const all = lists.flatMap((l) => l.data?.items ?? []);
  return {
    all,
    counts: employerCounts(all),
    loading: lists.some((l) => l.isPending),
    error: lists.some((l) => l.isError),
    capped: lists.some((l) => l.data?.capped),
    refetch: () => lists.forEach((l) => void l.refetch()),
  };
}

/** Paid unlocks per employer, from every payment there is (read only when a panel asks). */
function useUnlocks(enabled: boolean) {
  return useQuery({
    queryKey: ["superadmin", "payments", "all"],
    queryFn: async () => unlocksByEmployer((await api.listAdminPaymentsSince(null)).items),
    enabled,
    staleTime: 60_000,
    retry: false,
  });
}

export function employerTiles(counts: ReturnType<typeof employerCounts>, ready: boolean): Tile[] {
  return [
    { key: "total", label: "Total employers", value: ready ? counts.total : undefined },
    { key: "pending", label: "Waiting for approval", value: ready ? counts.pending : undefined, gold: true, note: "Need a decision" },
    { key: "approved", label: "Approved", value: ready ? counts.approved : undefined, note: "Can post jobs" },
    { key: "rejected", label: "Rejected", value: ready ? counts.rejected : undefined },
  ];
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[8rem_minmax(0,1fr)] gap-3 border-t border-ac-line py-2.5 first:border-t-0">
      <dt className="text-ac-small text-ac-muted">{label}</dt>
      <dd className="text-ac-small [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

type Asking = "approve" | "reject" | null;

/** The full details of one employer, and Approve or Reject while they are waiting. Both ask first. */
function EmployerPanel({ employer, onClose }: { employer: Approval; onClose: () => void }) {
  const decision = useDecision();
  const client = useQueryClient();
  const toast = useToast();
  const unlocks = useUnlocks(true);
  const [asking, setAsking] = useState<Asking>(null);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const name = companyName(employer);
  const status = EMPLOYER_STATUS[employer.status];
  const c = employer.company;

  useEffect(() => {
    if (asking === "approve") confirmRef.current?.focus();
    if (asking === "reject") reasonRef.current?.focus();
  }, [asking]);

  async function run() {
    if (!asking) return;
    const text = reason.trim();
    if (asking === "reject") {
      if (!text) return setReasonError("Give a reason. The employer sees it in their email.");
      if (text.length > REJECT_REASON_MAX) return setReasonError(`Use ${REJECT_REASON_MAX} characters or fewer.`);
    }
    setNote(null);
    try {
      await decision.mutateAsync({ userId: employer.user_id, to: asking === "approve" ? "approved" : "rejected", reason: asking === "reject" ? text : undefined });
      void client.invalidateQueries({ queryKey: ["superadmin", "stats"] });
      toast.show(asking === "approve" ? `${name} approved. They can post jobs now.` : `${name} rejected. They will get an email with your reason.`, "success");
      setAsking(null);
      setReason("");
    } catch (error) {
      setNote(error instanceof ApiError && error.status !== 0 ? error.message : "Check your connection, then try again.");
    }
  }

  return (
    <section aria-labelledby="employer-title" className="flex flex-col gap-5">
      <div className="flex items-start gap-3">
        <Initials name={employer.company.company_name.trim() || employer.full_name} size={44} />
        <div className="min-w-0 flex-1">
          <h2 id="employer-title" className="ac-serif text-ac-heading [overflow-wrap:anywhere]">
            {name}
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <TonePill tone={status.tone}>{status.label}</TonePill>
            <span className="text-ac-caption text-ac-muted">Registered {formatDate(employer.created_at)}</span>
          </div>
        </div>
        <button type="button" aria-label="Close" onClick={onClose} className="grid size-11 shrink-0 place-items-center rounded-full text-ac-muted hover:bg-ac-sunken hover:text-ac-ink">
          <X className="size-5" aria-hidden="true" />
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-ac-row bg-ac-sunken p-3">
          <p className="text-ac-caption text-ac-muted">Unlocked candidates</p>
          <p className="ac-serif text-ac-heading leading-tight">{unlocks.data ? (unlocks.data.get(employer.user_id) ?? 0) : unlocks.isError ? "–" : "…"}</p>
        </div>
        <div className="rounded-ac-row bg-ac-sunken p-3">
          <p className="text-ac-caption text-ac-muted">Jobs posted</p>
          <p className="text-ac-small leading-tight font-medium text-ac-muted">Not available yet</p>
        </div>
      </div>

      <div>
        <h3 className="mb-1 text-ac-caption font-semibold tracking-wide text-ac-muted uppercase">Company</h3>
        <dl>
          <Fact label="Industry">{c.industry || "Not given"}</Fact>
          <Fact label="Size">{c.size ? `${c.size} people` : "Not given"}</Fact>
          <Fact label="Location">{c.location || "Not given"}</Fact>
          <Fact label="Website">
            {c.website ? (
              <a href={c.website} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-ac-brand-ink hover:underline">
                <span>
                  <Breakable text={c.website.replace(/^https?:\/\//, "")} />
                </span>
                <ExternalLink className="size-3.5" aria-hidden="true" />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            ) : (
              "Not given"
            )}
          </Fact>
          <Fact label="About">{c.description ? <span className="whitespace-pre-line">{c.description}</span> : "Not given"}</Fact>
        </dl>
      </div>

      <div>
        <h3 className="mb-1 text-ac-caption font-semibold tracking-wide text-ac-muted uppercase">Contact</h3>
        <dl>
          <Fact label="Name">{employer.full_name}</Fact>
          <Fact label="Email">{employer.email ? <Breakable text={employer.email} /> : "Not given"}</Fact>
          <Fact label="Phone">{employer.phone ? `+${employer.phone}` : "Not given"}</Fact>
          {employer.decided_at ? <Fact label={employer.status === "rejected" ? "Rejected" : "Approved"}>{when(employer.decided_at)}</Fact> : null}
          {employer.reason ? <Fact label={employer.status === "rejected" ? "Reason" : "Note"}>{employer.reason}</Fact> : null}
        </dl>
      </div>

      {employer.status === "pending" ? (
        <div className="border-t border-ac-line pt-5">
          {note ? (
            <p role="alert" className="mb-3 rounded-ac-row bg-ac-danger-soft p-3 text-ac-small [overflow-wrap:anywhere] text-ac-danger">
              {note}
            </p>
          ) : null}
          {asking === null ? (
            <div className="flex flex-wrap gap-2">
              <button type="button" className={button.brand} onClick={() => setAsking("approve")}>
                Approve
              </button>
              <button type="button" className={button.dangerQuiet} onClick={() => setAsking("reject")}>
                Reject
              </button>
            </div>
          ) : (
            <div
              role="group"
              aria-label={`${asking === "approve" ? "Approve" : "Reject"} ${name}?`}
              className={`ac-pop-in flex flex-col gap-3 rounded-ac-row border-2 p-4 ${asking === "approve" ? "border-ac-brand/40" : "border-ac-danger/40"}`}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setAsking(null);
                }
              }}
            >
              <p className="text-ac-small font-semibold">
                {asking === "approve" ? `Approve ${name}? They can post jobs and unlock candidates straight away, and get an email to say so.` : `Reject ${name}? They get an email with your reason and can’t post jobs.`}
              </p>
              {asking === "reject" ? (
                <label className="flex flex-col gap-1.5">
                  <span className="text-ac-caption font-semibold text-ac-muted">Reason (the employer sees this)</span>
                  <textarea
                    ref={reasonRef}
                    value={reason}
                    rows={4}
                    maxLength={REJECT_REASON_MAX + 50}
                    aria-invalid={reasonError ? true : undefined}
                    aria-describedby="reason-help"
                    onChange={(e) => {
                      setReason(e.target.value);
                      setReasonError(null);
                    }}
                    className="w-full resize-y rounded-ac-row border border-ac-line-strong bg-ac-surface px-4 py-3 text-ac-body text-ac-ink placeholder:text-ac-faint focus:border-ac-brand-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ac-ink sm:text-ac-small"
                  />
                  <span id="reason-help" className={`text-ac-caption ${reasonError ? "text-ac-danger" : "text-ac-muted"}`}>
                    {reasonError ?? `${reason.trim().length} of ${REJECT_REASON_MAX} characters`}
                  </span>
                </label>
              ) : null}
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" className={button.quiet} onClick={() => setAsking(null)}>
                  Cancel
                </button>
                <button
                  ref={confirmRef}
                  type="button"
                  className={asking === "approve" ? button.brand : button.danger}
                  disabled={decision.isPending}
                  aria-busy={decision.isPending}
                  onClick={() => void run()}
                >
                  {decision.isPending ? "Working…" : asking === "approve" ? "Yes, approve" : "Yes, reject"}
                </button>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}

function EmployerRow({ employer, wide, onOpen }: { employer: Approval; wide: boolean; onOpen: () => void }) {
  const name = companyName(employer);
  const status = EMPLOYER_STATUS[employer.status];
  const cell = "px-4 py-3 align-middle md:px-5";
  const view = (
    <button
      type="button"
      className={`${button.light} h-9 px-4`}
      aria-label={`View ${name}`}
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
    >
      View
    </button>
  );
  return (
    <tr className="cursor-pointer border-t border-ac-line transition-colors first:border-t-0 hover:bg-ac-canvas" onClick={onOpen}>
      <td className={cell}>
        <div className="flex min-w-0 items-center gap-3">
          <Initials name={employer.company.company_name.trim() || employer.full_name} />
          <div className="min-w-0">
            <p className="truncate text-ac-small font-semibold">{name}</p>
            <p className="truncate text-ac-caption text-ac-muted">{[employer.company.industry, employer.company.location].filter(Boolean).join(" · ") || "No details yet"}</p>
            {wide ? null : <p className="truncate text-ac-caption text-ac-muted">{employer.full_name}</p>}
          </div>
        </div>
      </td>
      {wide ? (
        <>
          <td className={cell}>
            <p className="truncate text-ac-small">{employer.full_name}</p>
            <p className="truncate text-ac-caption text-ac-muted">{employer.email ?? "No email"}</p>
          </td>
          <td className={`${cell} text-ac-small whitespace-nowrap text-ac-muted tabular-nums`}>{formatDate(employer.created_at)}</td>
        </>
      ) : null}
      <td className={cell}>
        <TonePill tone={status.tone}>{status.label}</TonePill>
      </td>
      <td className={`${cell} text-right`}>{view}</td>
    </tr>
  );
}

function readStart(): { tab: EmployerTab; q: string } {
  if (typeof window === "undefined") return { tab: "pending", q: "" };
  const s = new URLSearchParams(window.location.search);
  return { tab: parseEmployerTab(s.get("tab") ?? undefined), q: s.get("q") ?? "" };
}

/** The superadmin's employers: the numbers, tabs and search, the list, and a panel with the details. */
export function EmployersPage() {
  const wide = useWide();
  const list = useEmployerList();
  const [start] = useState(readStart);
  const [tab, setTab] = useState<EmployerTab>(start.tab);
  const [query, setQuery] = useState(start.q);
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = filterEmployers(list.all, tab, query);
  // The open employer is read from the lists, so a decision shows in the panel at once.
  const open = openId ? (list.all.find((a) => a.user_id === openId) ?? null) : null;

  useEffect(() => {
    const q = new URLSearchParams();
    if (tab !== "pending") q.set("tab", tab);
    if (query.trim()) q.set("q", query.trim());
    const s = q.toString();
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${s ? `?${s}` : ""}`);
  }, [tab, query]);
  const reportQuery = new URLSearchParams({ tab, ...(query.trim() ? { q: query.trim() } : {}) }).toString();

  return (
    <div className="ac-page-enter mx-auto flex max-w-[1280px] flex-col gap-4">
      <PageHeader
        title="Employers"
        lead="Everyone who signed up to hire. Approve or reject the ones waiting."
        actions={
          <Link href={`/superadmin/employers/report?${reportQuery}`} className={button.light}>
            <FileDown className="size-4" aria-hidden="true" /> Download PDF
          </Link>
        }
      />

      {list.loading ? (
        <ul aria-label="Loading the numbers" className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[0, 1, 2, 3].map((n) => (
            <li key={n}>
              <Skeleton className="h-[7.25rem] rounded-ac-tile" />
            </li>
          ))}
        </ul>
      ) : (
        <Tiles tiles={employerTiles(list.counts, !list.error)} columns="grid-cols-2 md:grid-cols-4" label="Employer numbers" />
      )}

      <section aria-label="Employer list" className={cardFlat}>
        <div className="flex flex-wrap items-center gap-3 p-4 sm:p-5">
          <Segmented<EmployerTab> label="Show" value={tab} onChange={setTab} options={EMPLOYER_TABS} />
          <div role="search" className="relative min-w-[12rem] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-ac-muted" aria-hidden="true" />
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search employers by company or contact email" placeholder="Company or contact email" className={`${field} pl-11`} />
          </div>
        </div>

        {list.loading ? (
          <div role="status" aria-label="Loading employers" className="flex flex-col gap-2 px-4 pb-4 sm:px-5 sm:pb-5">
            <span className="sr-only">Loading employers…</span>
            {[0, 1, 2, 3, 4].map((n) => (
              <Skeleton key={n} className="h-14" />
            ))}
          </div>
        ) : list.error ? (
          <div role="alert" className="flex flex-col items-center gap-3 px-4 pb-6 text-center">
            <p className="text-ac-small font-semibold">We couldn’t load the employers</p>
            <p className="text-ac-small text-ac-muted">Check your connection, then try again.</p>
            <button type="button" className={button.dark} onClick={list.refetch}>
              Try again
            </button>
          </div>
        ) : rows.length === 0 ? (
          <div className="px-4 pb-4 sm:px-5 sm:pb-5">
            {query.trim() ? (
              <Empty icon={SearchX} title={`No employer matches “${query.trim()}”`} body="Check the spelling, or look in another tab." />
            ) : (
              <Empty icon={Building2} title={tab === "pending" ? "Nobody is waiting" : `No ${EMPLOYER_TABS.find((t) => t.value === tab)?.label.toLowerCase()} employers`} body={tab === "pending" ? "New employer sign-ups will show here for a decision." : "Employers show here once they are in this state."} />
            )}
          </div>
        ) : (
          <div className="pb-2">
            {list.capped ? <p className="px-5 pb-2 text-ac-caption text-ac-muted">Showing the newest 1,000 in each state.</p> : null}
            <table className="w-full table-fixed text-left">
              <caption className="sr-only">Employers, newest sign-up first</caption>
              <colgroup>
                <col />
                {wide ? (
                  <>
                    <col className="w-[28%]" />
                    <col className="w-32" />
                  </>
                ) : null}
                <col className={wide ? "w-28" : "w-[5.5rem]"} />
                <col className={wide ? "w-24" : "w-20"} />
              </colgroup>
              <thead className="sticky top-0 z-10 lg:top-ac-topbar">
                <tr className="border-y border-ac-line bg-ac-sunken text-ac-caption tracking-wide text-ac-muted uppercase">
                  <th scope="col" className="px-4 py-2.5 font-semibold md:px-5">Company</th>
                  {wide ? (
                    <>
                      <th scope="col" className="px-4 py-2.5 font-semibold md:px-5">Contact</th>
                      <th scope="col" className="px-4 py-2.5 font-semibold md:px-5">Registered</th>
                    </>
                  ) : null}
                  <th scope="col" className="px-4 py-2.5 font-semibold md:px-5">Status</th>
                  <th scope="col" className="px-4 py-2.5 md:px-5">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <EmployerRow key={e.user_id} employer={e} wide={wide} onOpen={() => setOpenId(e.user_id)} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {open ? (
        <Modal labelledBy="employer-title" side onClose={() => setOpenId(null)}>
          <EmployerPanel employer={open} onClose={() => setOpenId(null)} />
        </Modal>
      ) : null}
    </div>
  );
}
