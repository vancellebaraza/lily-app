"use client";

import { Megaphone, Send } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { Announcement } from "@/lib/api";
import { button, card, CardTitle, Empty, field, PageHeader, Skeleton } from "@/features/superadmin/ui";
import { useCreateAnnouncement, useRemoveAnnouncement, useStaffAnnouncements } from "./useAnnouncements";
import { formatWhen, LIMITS, readByWords, sendErrorWords } from "./words";
import "./announcements.css";

/** "12 of 120", turning to a warning colour in the last tenth. */
function Counter({ id, length, max }: { id: string; length: number; max: number }) {
  const near = length > max * 0.9;
  return (
    <p id={id} className={`text-right text-ac-caption tabular-nums ${near ? "font-semibold text-ac-danger" : "text-ac-muted"}`}>
      {length} of {max}
      <span className="sr-only"> characters used</span>
    </p>
  );
}

function Composer() {
  const create = useCreateAnnouncement();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [sent, setSent] = useState(false);
  const titleInput = useRef<HTMLInputElement>(null);
  const ids = { title: useId(), body: useId(), titleCount: useId(), bodyCount: useId(), heading: useId() };
  const empty = title.trim() === "" || body.trim() === "";

  function edit(next: () => void) {
    next();
    setSent(false);
    if (create.isError) create.reset();
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (empty || create.isPending) return;
    create.mutate(
      { title: title.trim(), body: body.trim() },
      {
        onSuccess: () => {
          setTitle("");
          setBody("");
          setSent(true);
          titleInput.current?.focus();
        },
      },
    );
  }

  return (
    <section aria-labelledby={ids.heading} className={card}>
      <CardTitle id={ids.heading} icon={Megaphone} tone="ember" title="New announcement" hint="Every job seeker sees it under the bell in their account." />
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={ids.title} className="text-ac-small font-semibold">
            Title
          </label>
          <input
            ref={titleInput}
            id={ids.title}
            value={title}
            maxLength={LIMITS.title}
            autoComplete="off"
            aria-describedby={ids.titleCount}
            placeholder="For example: Short courses start in January"
            onChange={(e) => edit(() => setTitle(e.target.value))}
            className={field}
          />
          <Counter id={ids.titleCount} length={title.length} max={LIMITS.title} />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={ids.body} className="text-ac-small font-semibold">
            Message
          </label>
          <textarea
            id={ids.body}
            value={body}
            maxLength={LIMITS.body}
            rows={5}
            aria-describedby={ids.bodyCount}
            placeholder="What do job seekers need to know?"
            onChange={(e) => edit(() => setBody(e.target.value))}
            className="min-h-32 w-full resize-y rounded-ac-row border border-ac-line-strong bg-ac-surface px-4 py-3 text-ac-body text-ac-ink placeholder:text-ac-faint focus:border-ac-brand-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ac-ink sm:text-ac-small"
          />
          <Counter id={ids.bodyCount} length={body.length} max={LIMITS.body} />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={empty || create.isPending} aria-busy={create.isPending || undefined} className={button.brand}>
            <Send aria-hidden="true" className="size-4" />
            {create.isPending ? "Sending…" : "Send to all job seekers"}
          </button>
          {/* One live region for the result, so a screen reader hears it once. */}
          <div aria-live="polite" className="min-w-0 flex-1">
            {sent ? (
              <p role="status" className="ann-note text-ac-small font-semibold text-ac-ok">
                Sent. Job seekers will see it under the bell.
              </p>
            ) : null}
          </div>
        </div>
        {create.isError ? (
          <p role="alert" className="ann-note rounded-ac-row bg-ac-danger-soft px-4 py-3 text-ac-small font-medium text-ac-danger">
            {sendErrorWords(create.error)}
          </p>
        ) : null}
      </form>
    </section>
  );
}

function Row({ announcement, onRemoved }: { announcement: Announcement; onRemoved: () => void }) {
  const remove = useRemoveAnnouncement();
  const [asking, setAsking] = useState(false);
  const removeButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const was = useRef(asking);

  // Opening the confirm step puts focus on "Keep it"; closing it puts focus back on "Remove".
  // Only on a real change, so a fresh row (or React running effects twice in development) never takes focus.
  useEffect(() => {
    if (was.current === asking) return;
    was.current = asking;
    (asking ? keepButton : removeButton).current?.focus();
  }, [asking]);

  return (
    <li className="ann-in">
      <article aria-labelledby={titleId} className="flex flex-col gap-2 rounded-ac-row border border-ac-line bg-ac-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
          <h3 id={titleId} className="min-w-0 text-ac-lead font-semibold [overflow-wrap:anywhere]">
            {announcement.title}
          </h3>
          <p className="shrink-0 text-ac-small text-ac-muted">
            <time dateTime={announcement.created_at}>{formatWhen(announcement.created_at)}</time>
          </p>
        </div>
        <p className="text-ac-small text-ac-muted">By {announcement.author_name}</p>
        <p className="whitespace-pre-line text-ac-small [overflow-wrap:anywhere]">{announcement.body}</p>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
          <p className="text-ac-small font-semibold">{readByWords(announcement.read_count)}</p>
          {asking ? (
            <div role="group" aria-label="Remove this announcement" className="ann-note flex flex-wrap items-center gap-2">
              <p className="text-ac-small">Remove it? Job seekers will no longer see it.</p>
              <button
                ref={keepButton}
                type="button"
                onClick={() => setAsking(false)}
                className={button.light}
              >
                Keep it
              </button>
              <button
                type="button"
                onClick={() => {
                  remove.mutate(announcement);
                  onRemoved();
                }}
                className={button.danger}
              >
                Yes, remove
              </button>
            </div>
          ) : (
            <button
              ref={removeButton}
              type="button"
              onClick={() => setAsking(true)}
              aria-label={`Remove “${announcement.title}”`}
              className={button.dangerQuiet}
            >
              Remove
            </button>
          )}
        </div>
      </article>
    </li>
  );
}

function SentList() {
  const list = useStaffAnnouncements();
  const remove = useRemoveAnnouncement();
  const heading = useRef<HTMLHeadingElement>(null);
  const [notice, setNotice] = useState("");
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  const headingId = useId();

  return (
    <section aria-labelledby={headingId} className={card}>
      <h2 id={headingId} ref={heading} tabIndex={-1} className="mb-4 text-ac-lead font-semibold outline-none">
        Sent announcements
      </h2>
      <p aria-live="polite" className="sr-only">
        {notice}
      </p>
      {remove.isError ? (
        <p role="alert" className="mb-3 rounded-ac-row bg-ac-danger-soft px-4 py-3 text-ac-small text-ac-danger">
          We couldn’t remove it, so it is back in the list. Please try again.
        </p>
      ) : null}
      {list.isPending ? (
        <div role="status" aria-label="Loading announcements" className="flex flex-col gap-3">
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
        </div>
      ) : list.isError && !list.data ? (
        <div role="alert" className="flex flex-col items-start gap-3">
          <p className="text-ac-small">We couldn’t load the announcements.</p>
          <button type="button" onClick={() => void list.refetch()} className={button.light}>
            Try again
          </button>
        </div>
      ) : rows.length === 0 ? (
        <Empty icon={Megaphone} title="No announcements yet." body="What you send shows here, newest first." />
      ) : (
        <>
          <ul className="flex flex-col gap-3">
            {rows.map((a) => (
              <Row
                key={a.id}
                announcement={a}
                onRemoved={() => {
                  setNotice(`Removed “${a.title}”.`);
                  // The row is gone, so its buttons are too: put focus somewhere that still exists.
                  heading.current?.focus();
                }}
              />
            ))}
          </ul>
          {list.hasNextPage ? (
            <div className="mt-4 flex justify-center">
              <button type="button" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage} aria-busy={list.isFetchingNextPage || undefined} className={button.light}>
                {list.isFetchingNextPage ? "Loading…" : "Show more"}
              </button>
            </div>
          ) : null}
          {list.isFetchNextPageError ? (
            <p role="alert" className="mt-3 text-center text-ac-small text-ac-danger">
              We couldn’t load more. Please try again.
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}

/** /admin/announcements and /superadmin/announcements: write one, and see what was sent. */
export function StaffAnnouncementsPage() {
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title="Announcements" lead="Send a short notice to every job seeker." />
      <Composer />
      <SentList />
    </div>
  );
}
