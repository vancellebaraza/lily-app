"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { Button, buttonClass } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { BellIcon } from "@/components/ui/icons";
import type { SeekerAnnouncement } from "@/lib/api";
import { useMarkAllRead, useMarkRead, useMyAnnouncements } from "./useAnnouncements";
import { formatWhen } from "./words";
import "./announcements.css";

/**
 * One announcement: the title is a button that opens it. Closed it shows two lines of the message;
 * opening it shows all of it and tells the server it was read. A dot (and hidden words) marks unread ones.
 */
function Item({ announcement, compact }: { announcement: SeekerAnnouncement; compact: boolean }) {
  const markRead = useMarkRead();
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const stateId = useId();
  const titleId = useId();
  const whenId = useId();
  const unread = !announcement.read;

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next && unread) markRead.mutate(announcement.id);
  }

  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        // A short name (state and title); the time is read after it. The preview is not repeated.
        aria-labelledby={unread ? `${stateId} ${titleId}` : titleId}
        aria-describedby={whenId}
        onClick={toggle}
        className={`press flex w-full min-h-touch items-start gap-3 rounded-control text-left transition-colors duration-(--motion-duration) ease-calm hover:bg-accent-tint ${compact ? "px-2 py-2.5" : "px-4 py-3.5"}`}
      >
        <span aria-hidden="true" className={`mt-2 size-2.5 shrink-0 rounded-full ${unread ? "bg-accent" : "bg-transparent"}`} />
        <span className="min-w-0 flex-1">
          {unread ? (
            <span id={stateId} className="sr-only">
              Unread:
            </span>
          ) : null}
          <span id={titleId} className={`block [overflow-wrap:anywhere] ${unread ? "font-bold" : "font-medium"}`}>
            {announcement.title}
          </span>
          <span id={whenId} className="mt-0.5 block text-small text-ink-soft">
            <time dateTime={announcement.created_at}>{formatWhen(announcement.created_at)}</time>
          </span>
          {open ? null : <span aria-hidden="true" className="mt-1 line-clamp-2 block text-small text-ink-soft [overflow-wrap:anywhere]">{announcement.body}</span>}
        </span>
      </button>
      <div id={bodyId} hidden={!open} className={`ann-open pb-3 ${compact ? "pr-2 pl-[2.125rem]" : "pr-4 pl-[2.625rem]"}`}>
        <p className="whitespace-pre-line [overflow-wrap:anywhere]">{announcement.body}</p>
      </div>
    </li>
  );
}

/** The list both the bell panel and the page use: newest first, mark all as read, show more. */
function AnnouncementList({ compact }: { compact: boolean }) {
  const list = useMyAnnouncements();
  const markAll = useMarkAllRead();
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  const unread = list.data?.pages[0]?.unread_count ?? 0;

  if (list.isPending) {
    return (
      <div role="status" aria-label="Loading announcements" className="flex flex-col gap-2">
        <span className="sr-only">Loading announcements…</span>
        {[0, 1, 2].map((n) => (
          <div key={n} aria-hidden="true" className="shell-skeleton h-16 rounded-control bg-hairline" />
        ))}
      </div>
    );
  }
  if (list.isError && !list.data) {
    return (
      <div role="alert" className="flex flex-col items-start gap-3">
        <p>We couldn’t load the announcements.</p>
        <Button variant="secondary" onClick={() => void list.refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  if (rows.length === 0) {
    return (
      <p role="status" className="py-4 text-center font-bold">
        No announcements yet.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p aria-live="polite" className="text-small text-ink-soft">
          {unread === 0 ? "All read." : `${unread} unread`}
        </p>
        {unread > 0 ? (
          <Button variant="quiet" className="press px-3" onClick={() => markAll.mutate()} disabled={markAll.isPending}>
            Mark all as read
          </Button>
        ) : null}
      </div>
      {markAll.isError ? (
        <p role="alert" className="text-small text-danger">
          We couldn’t mark them as read. Please try again.
        </p>
      ) : null}
      <ul className={`flex flex-col ${compact ? "gap-0.5" : "gap-1"}`}>
        {rows.map((a) => (
          <Item key={a.id} announcement={a} compact={compact} />
        ))}
      </ul>
      {list.hasNextPage ? (
        <Button variant="secondary" className="self-center" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          Show more
        </Button>
      ) : null}
      {list.isFetchNextPageError ? (
        <p role="alert" className="text-center text-small text-danger">
          We couldn’t load more. Please try again.
        </p>
      ) : null}
    </div>
  );
}

/** What the bell opens for a job seeker. */
export function SeekerAnnouncementsPanel() {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3 p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 id={headingId} className="min-w-0 text-body font-bold">
          Announcements
        </h2>
        <span aria-hidden="true" className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-[#fff1d9]">
          <BellIcon className="size-5" />
        </span>
      </div>
      <AnnouncementList compact />
      <Link href="/seeker/announcements" className={buttonClass("secondary", "min-h-touch")}>
        Open the announcements page
      </Link>
    </section>
  );
}

/** `/seeker/announcements`: the same list as the bell, on a page of its own. */
export function SeekerAnnouncementsPage() {
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display font-semibold">Announcements</h1>
        <p className="max-w-prose text-ink-soft">News from the Apptitude team, newest first. Open one to read all of it.</p>
      </header>
      <Card className="max-w-3xl">
        <AnnouncementList compact={false} />
      </Card>
    </div>
  );
}
