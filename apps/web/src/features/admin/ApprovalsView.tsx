"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import type { Approval, Decision } from "@/lib/api";
import { formatCount, formatDate } from "@/lib/format";
import { ApprovalDetail } from "./ApprovalDetail";
import { StatusBadge } from "./StatusBadge";
import { companyName, useApprovals } from "./useAdmin";

const TABS: { status: Decision; label: string }[] = [
  { status: "pending", label: "Waiting" },
  { status: "approved", label: "Approved" },
  { status: "rejected", label: "Rejected" },
];

const EMPTY: Record<Decision, { title: string; text: string }> = {
  pending: { title: "No employers are waiting", text: "When an employer signs up, they will show up here for you to review." },
  approved: { title: "No approved employers yet", text: "Employers you approve will be listed here." },
  rejected: { title: "No rejected employers", text: "Employers you reject will be listed here, with your reason." },
};

const desktop = () => typeof window.matchMedia === "function" && window.matchMedia("(min-width: 1024px)").matches;

function ListSkeleton() {
  return (
    <div role="status" aria-label="Loading employers" className="flex flex-col gap-2 p-3">
      <span className="sr-only">Loading employers…</span>
      {[0, 1, 2, 3].map((n) => (
        <div key={n} aria-hidden="true" className="shell-skeleton h-[4.5rem] rounded-card-lg bg-hairline" />
      ))}
    </div>
  );
}

function Row({
  approval,
  selected,
  onOpen,
  buttonRef,
}: {
  approval: Approval;
  selected: boolean;
  onOpen: () => void;
  buttonRef: (el: HTMLButtonElement | null) => void;
}) {
  return (
    <li>
      <button
        ref={buttonRef}
        type="button"
        onClick={onOpen}
        aria-current={selected ? "true" : undefined}
        className={`press flex min-h-[4.5rem] w-full items-center gap-3 rounded-card-lg px-4 py-3 text-left transition-colors duration-(--motion-duration) ease-press ${
          selected ? "bg-admin-accent-tint ring-2 ring-accent ring-inset" : "hover:bg-canvas"
        }`}
      >
        <span className="min-w-0 flex-1">
          <span dir="auto" className="block truncate font-semibold">
            {companyName(approval)}
          </span>
          <span dir="auto" className="block truncate text-small text-ink-soft">
            {approval.full_name}
          </span>
          <span className="block text-small text-ink-soft">{formatDate(approval.created_at)}</span>
        </span>
        <StatusBadge status={approval.status} />
      </button>
    </li>
  );
}

/**
 * The approvals screen: a status switch, the list of employers (newest first), and the company
 * details of the one that is open. From 1024px the list and the details sit side by side. On a phone
 * only one shows at a time: the list, or the details with a Back button. `selectedId` lives in the
 * address (`?id=`), so Back works and a link opens straight to one employer.
 */
export function ApprovalsView({ selectedId, onSelect }: { selectedId: string | null; onSelect: (id: string | null) => void }) {
  const [status, setStatus] = useState<Decision>("pending");
  const list = useApprovals(status);

  // Only move focus after the person has acted: never on the first paint of a deep link.
  const [interacted, setInteracted] = useState(false);
  const rows = useRef(new Map<string, HTMLButtonElement | null>());
  const listTitle = useRef<HTMLHeadingElement>(null);

  const items = list.data?.items ?? [];
  const selected = selectedId ? items.find((item) => item.user_id === selectedId) : undefined;
  const title = TABS.find((tab) => tab.status === status)!.label;

  function open(id: string) {
    setInteracted(true);
    onSelect(id);
  }

  function back() {
    const id = selectedId;
    onSelect(null);
    // Back to the list: focus the row that was open, so the person is where they were.
    requestAnimationFrame(() => {
      const row = id ? rows.current.get(id) : null;
      (row ?? listTitle.current)?.focus();
    });
  }

  function done(updated: Approval) {
    setInteracted(true);
    // The decided employer leaves this list. On a wide screen carry on with the next one; on a phone go back to the list.
    const at = items.findIndex((item) => item.user_id === updated.user_id);
    const next = items[at + 1] ?? items[at - 1];
    if (desktop() && next && next.user_id !== updated.user_id) onSelect(next.user_id);
    else {
      onSelect(null);
      requestAnimationFrame(() => listTitle.current?.focus());
    }
  }

  function pick(next: Decision) {
    if (next === status) return;
    setStatus(next);
    onSelect(null);
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display font-semibold">Approvals</h1>
        <p className="text-ink-soft">Check each new employer before they can post jobs or look at candidates.</p>
      </header>

      <div role="group" aria-label="Show employers that are" className="flex w-full gap-1 self-start rounded-pill bg-surface p-1 shadow-round sm:w-auto">
        {TABS.map((tab) => (
          <button
            key={tab.status}
            type="button"
            aria-pressed={status === tab.status}
            onClick={() => pick(tab.status)}
            className={`press min-h-touch flex-1 rounded-pill px-5 font-semibold transition-colors duration-(--motion-duration) ease-press sm:flex-none ${
              status === tab.status ? "bg-accent text-on-accent" : "text-ink-soft hover:bg-canvas"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <section
          aria-labelledby="list-title"
          className={`overflow-hidden rounded-card-lg border border-card-edge bg-surface ${selectedId ? "max-lg:hidden" : ""}`}
        >
          <h2 id="list-title" ref={listTitle} tabIndex={-1} className="border-b border-hairline px-5 py-4 text-lead font-semibold outline-none">
            {title}
            {list.isSuccess ? <span className="ml-2 font-normal text-ink-soft">{formatCount(items.length, list.data.capped)}</span> : null}
          </h2>
          {list.isPending ? (
            <ListSkeleton />
          ) : list.isError ? (
            <div role="alert" className="flex flex-col items-start gap-3 p-5">
              <p className="text-ink-soft">We couldn’t load this list. Check your connection, then try again.</p>
              <Button onClick={() => void list.refetch()}>Try again</Button>
            </div>
          ) : items.length === 0 ? (
            <div className="flex flex-col gap-1 p-5">
              <p className="font-semibold">{EMPTY[status].title}</p>
              <p className="text-ink-soft">{EMPTY[status].text}</p>
            </div>
          ) : (
            <>
              <ul aria-labelledby="list-title" className="flex flex-col gap-1 p-2">
                {items.map((approval) => (
                  <Row
                    key={approval.user_id}
                    approval={approval}
                    selected={approval.user_id === selectedId}
                    onOpen={() => open(approval.user_id)}
                    buttonRef={(el) => void rows.current.set(approval.user_id, el)}
                  />
                ))}
              </ul>
              {list.data.capped ? <p className="px-5 pb-4 text-small text-ink-soft">Showing the first {formatCount(items.length)}.</p> : null}
            </>
          )}
        </section>

        <div className={`flex flex-col gap-3 ${selectedId ? "" : "max-lg:hidden"}`}>
          {selectedId ? (
            <button type="button" onClick={back} className="press -mb-1 inline-flex min-h-touch items-center gap-1 self-start rounded-pill px-3 font-semibold text-accent hover:bg-accent-tint lg:hidden">
              <span aria-hidden="true">←</span> All employers
            </button>
          ) : null}
          {selected ? (
            <ApprovalDetail approval={selected} focusHeading={interacted} onDone={done} />
          ) : selectedId && list.isSuccess ? (
            <div role="status" className="flex flex-col gap-1 rounded-card-lg border border-card-edge bg-surface p-6">
              <p className="font-semibold">That employer isn’t in this list</p>
              <p className="text-ink-soft">They may have been decided already. Try another tab, or choose one from the list.</p>
            </div>
          ) : selectedId ? (
            <ListSkeleton />
          ) : (
            <div className="rounded-card-lg border border-dashed border-line/60 p-8 text-center text-ink-soft">
              Choose an employer to see their company details.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
