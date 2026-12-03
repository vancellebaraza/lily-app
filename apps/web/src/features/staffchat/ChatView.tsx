"use client";

import { ArrowDown, ArrowLeft, MessagesSquare, Search, Send, Users } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSession } from "@/features/auth/session";
import { button, Empty, Skeleton, useWide } from "@/features/superadmin/ui";
import { api } from "@/lib/api";
import { CHAT_MESSAGE_MAX } from "@/lib/api/types";
import type { ChatMessage, ChatThread, Role } from "@/lib/api";
import { useChatThreads, useLatestMessages, useMarkThreadRead, useSendChatMessage } from "./useStaffChat";
import { clock, dayKey, dayLabel, listTime, sendErrorWords, threadKey, threadName } from "./words";
import "./staffchat.css";

type StaffRole = Extract<Role, "admin" | "superadmin">;

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ac-ink";

/** The small unread number in the thread list. Hidden at 0, "9+" above 9. */
function RowBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span aria-hidden="true" className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-ac-brand px-1.5 text-ac-caption font-bold text-ac-white tabular-nums">
      {count > 9 ? "9+" : count}
    </span>
  );
}

// ---- thread list ---------------------------------------------------------------------------------

function ThreadList({ role, threads, selected, onSelect }: { role: StaffRole; threads: ChatThread[]; selected: string | null; onSelect: (key: string) => void }) {
  const [query, setQuery] = useState("");
  const searchId = useId();
  const needle = query.trim().toLowerCase();
  const shown = threads.filter((t) => t.kind === "all_admins" || !needle || (t.admin_name ?? "").toLowerCase().includes(needle));
  const noMatch = needle !== "" && !shown.some((t) => t.kind === "direct");

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {role === "superadmin" ? (
        <div className="relative px-3 pt-3 pb-2">
          <label htmlFor={searchId} className="sr-only">
            Search admins
          </label>
          <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-6 size-4 -translate-y-[calc(50%-2px)] text-ac-faint" />
          <input
            id={searchId}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search admins"
            autoComplete="off"
            className={`h-11 w-full rounded-full border border-ac-line-strong bg-ac-surface pr-4 pl-9 text-ac-body text-ac-ink placeholder:text-ac-faint focus:border-ac-brand-ink sm:text-ac-small ${focusRing}`}
          />
        </div>
      ) : null}
      <ul aria-label="Conversations" className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {shown.map((t) => {
          const key = threadKey(t);
          const name = threadName(t, role);
          const active = key === selected;
          return (
            <li key={key}>
              <button
                type="button"
                onClick={() => onSelect(key)}
                aria-current={active ? "true" : undefined}
                aria-label={`${name}${t.unread_count > 0 ? `, ${t.unread_count} unread` : ""}`}
                className={`press flex w-full items-start gap-3 rounded-ac-row px-3 py-2.5 text-left transition-colors ${active ? "bg-ac-brand-soft" : "hover:bg-ac-sunken"} ${focusRing}`}
              >
                <span aria-hidden="true" className={`mt-0.5 grid size-9 shrink-0 place-items-center rounded-full ${t.kind === "all_admins" ? "bg-ac-gold-soft text-ac-ink" : "bg-ac-brand text-ac-white"}`}>
                  {t.kind === "all_admins" ? <Users className="size-4" /> : <span className="text-ac-caption font-semibold">{initials(name)}</span>}
                </span>
                <span aria-hidden="true" className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className={`truncate text-ac-small ${t.unread_count > 0 ? "font-bold" : "font-semibold"}`}>{name}</span>
                    {t.last_message_at ? <span className="shrink-0 text-ac-caption text-ac-muted">{listTime(t.last_message_at)}</span> : null}
                  </span>
                  <span className="mt-0.5 flex items-center justify-between gap-2">
                    <span className="truncate text-ac-caption text-ac-muted">{t.last_message_preview ?? (t.id ? "No messages yet" : "Start a conversation")}</span>
                    <RowBadge count={t.unread_count} />
                  </span>
                </span>
              </button>
            </li>
          );
        })}
        {noMatch ? <li className="px-3 py-4 text-center text-ac-small text-ac-muted">No admin matches “{query.trim()}”.</li> : null}
      </ul>
    </div>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "A";
}

// ---- conversation --------------------------------------------------------------------------------

const byTime = (a: ChatMessage, b: ChatMessage) => a.created_at.localeCompare(b.created_at);

function Composer({ thread, onSent }: { thread: ChatThread; onSent: () => void }) {
  const send = useSendChatMessage();
  const [text, setText] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  const counterId = useId();
  const errorId = useId();
  const empty = text.trim() === "";
  const near = text.length >= CHAT_MESSAGE_MAX - 200;

  function submit() {
    if (empty || send.isPending) return;
    send.mutate(
      { thread, body: text.trim() },
      {
        onSuccess: () => {
          setText("");
          onSent();
          area.current?.focus();
        },
      },
    );
  }

  return (
    <form
      className="border-t border-ac-line bg-ac-surface p-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {send.isError ? (
        <p id={errorId} role="alert" className="mb-2 rounded-ac-row bg-ac-danger-soft px-3 py-2 text-ac-small text-ac-danger">
          {sendErrorWords(send.error)}
        </p>
      ) : null}
      <div className="flex items-end gap-2">
        <label className="min-w-0 flex-1">
          <span className="sr-only">Message</span>
          <textarea
            ref={area}
            value={text}
            rows={1}
            maxLength={CHAT_MESSAGE_MAX}
            readOnly={send.isPending}
            aria-describedby={[near ? counterId : "", send.isError ? errorId : ""].filter(Boolean).join(" ") || undefined}
            placeholder="Write a message"
            onChange={(e) => {
              setText(e.target.value);
              if (send.isError) send.reset();
            }}
            onKeyDown={(e) => {
              // Enter sends; Shift+Enter is a new line. Not while an input method is still composing.
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            className={`block max-h-40 min-h-11 w-full resize-none rounded-ac-row border border-ac-line-strong bg-ac-surface px-4 py-2.5 text-ac-body text-ac-ink [field-sizing:content] placeholder:text-ac-faint focus:border-ac-brand-ink sm:text-ac-small ${focusRing}`}
          />
        </label>
        <button type="submit" disabled={empty || send.isPending} aria-busy={send.isPending || undefined} className={`${button.brand} size-11 shrink-0 px-0!`}>
          <Send aria-hidden="true" className="size-4" />
          <span className="sr-only">{send.isPending ? "Sending…" : "Send"}</span>
        </button>
      </div>
      <div className="mt-1 flex justify-between gap-2 px-1 text-ac-caption text-ac-muted">
        <span className="max-sm:hidden">Enter sends. Shift+Enter adds a new line.</span>
        {near ? (
          <span id={counterId} className={`ml-auto tabular-nums ${text.length >= CHAT_MESSAGE_MAX ? "font-semibold text-ac-danger" : ""}`}>
            {text.length} of {CHAT_MESSAGE_MAX}
            <span className="sr-only"> characters used</span>
          </span>
        ) : null}
      </div>
    </form>
  );
}

function Conversation({ thread, role, meId, onBack }: { thread: ChatThread; role: StaffRole; meId: string | null; onBack?: () => void }) {
  const threadId = thread.id;
  const latest = useLatestMessages(threadId);
  const markRead = useMarkThreadRead();
  const name = threadName(thread, role);
  const headingId = useId();

  // Every message seen so far, by id: polls and "Load earlier" both add to it, so nothing drops out.
  const [known, setKnown] = useState<Record<string, ChatMessage>>({});
  // Ids that arrived after the first load: only these slide in.
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());
  const [seenData, setSeenData] = useState<unknown>(null);
  if (latest.data && latest.data !== seenData) {
    setSeenData(latest.data);
    const next = { ...known };
    const firstLoad = Object.keys(known).length === 0;
    const arrived: string[] = [];
    for (const m of latest.data.items) {
      if (!next[m.id] && !firstLoad) arrived.push(m.id);
      next[m.id] = m;
    }
    setKnown(next);
    if (arrived.length) setFresh(new Set([...fresh, ...arrived]));
  }
  const messages = useMemo(() => Object.values(known).sort(byTime), [known]);

  // Earlier pages. `undefined` until the first page tells us where earlier ones start.
  const [olderCursor, setOlderCursor] = useState<string | null | undefined>(undefined);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState(false);
  const cursor = olderCursor === undefined ? latest.data?.next_cursor ?? null : olderCursor;
  async function loadEarlier() {
    if (!threadId || !cursor) return;
    setLoadingOlder(true);
    setOlderError(false);
    try {
      const page = await api.listChatMessages(threadId, cursor);
      setKnown((prev) => {
        const next = { ...prev };
        for (const m of page.items) next[m.id] = m;
        return next;
      });
      setOlderCursor(page.next_cursor);
    } catch {
      setOlderError(true);
    } finally {
      setLoadingOlder(false);
    }
  }

  // Mark read on opening, and again whenever a new message from someone else arrives while it is open.
  const newestOther = [...messages].reverse().find((m) => m.sender_id !== meId)?.id ?? null;
  const mark = markRead.mutate;
  useEffect(() => {
    if (threadId && document.visibilityState === "visible") mark(threadId);
  }, [threadId, newestOther, mark]);

  // Scrolling: stay at the bottom when the person is there; keep their place when they read older ones.
  const scroller = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const last = useRef<{ first: string | null; last: string | null; height: number }>({ first: null, last: null, height: 0 });
  const [unseen, setUnseen] = useState(0);
  const [heard, setHeard] = useState("");

  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const first = messages[0]?.id ?? null;
    const lastId = messages[messages.length - 1]?.id ?? null;
    const before = last.current;
    if (before.last === null && lastId !== null) {
      box.scrollTop = box.scrollHeight; // first load: start at the newest
    } else if (first !== before.first && lastId === before.last) {
      box.scrollTop += box.scrollHeight - before.height; // earlier ones above: keep the place
    } else if (lastId !== before.last && lastId !== null) {
      const at = messages.findIndex((m) => m.id === before.last);
      const added = messages.slice(at + 1);
      const mineOnly = added.every((m) => m.sender_id === meId);
      const others = added.filter((m) => m.sender_id !== meId);
      if (others.length) setHeard(others.length === 1 ? `New message from ${others[0].sender_name}.` : `${others.length} new messages.`);
      if (nearBottom.current || mineOnly) box.scrollTop = box.scrollHeight;
      else setUnseen((n) => n + others.length);
    }
    last.current = { first, last: lastId, height: box.scrollHeight };
  }, [messages, meId]);

  function onScroll() {
    const box = scroller.current;
    if (!box) return;
    nearBottom.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    if (nearBottom.current && unseen) setUnseen(0);
    last.current.height = box.scrollHeight;
  }

  function toBottom() {
    const box = scroller.current;
    if (!box) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? true;
    if (typeof box.scrollTo === "function") box.scrollTo({ top: box.scrollHeight, behavior: still ? "auto" : "smooth" });
    else box.scrollTop = box.scrollHeight;
    setUnseen(0);
  }

  // Group by day, oldest day first.
  const days: { key: string; label: string; items: ChatMessage[] }[] = [];
  for (const m of messages) {
    const key = dayKey(m.created_at);
    const day = days[days.length - 1];
    if (day?.key === key) day.items.push(m);
    else days.push({ key, label: dayLabel(m.created_at), items: [m] });
  }

  const readOnly = thread.kind === "all_admins" && role !== "superadmin";
  const hint = thread.kind === "all_admins" ? (role === "superadmin" ? "Every admin sees what you post here." : "Messages from the superadmin to every admin.") : role === "superadmin" ? "Only you and this admin see this." : "Only you and the superadmin see this.";

  return (
    <section aria-labelledby={headingId} className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-ac-line px-3 py-2.5">
        {onBack ? (
          <button type="button" onClick={onBack} className={`${button.quiet} size-11 shrink-0 px-0!`}>
            <ArrowLeft aria-hidden="true" className="size-5" />
            <span className="sr-only">Back to conversations</span>
          </button>
        ) : null}
        <div className="min-w-0 px-1">
          <h3 id={headingId} className="truncate text-ac-lead font-semibold">
            {name}
          </h3>
          <p className="truncate text-ac-caption text-ac-muted">{hint}</p>
        </div>
      </div>

      <div className="relative min-h-0 flex-1">
        <div ref={scroller} onScroll={onScroll} tabIndex={0} aria-label={`Messages with ${name}`} className={`h-full overflow-y-auto px-3 py-3 sm:px-4 ${focusRing} focus-visible:outline-offset-[-2px]`}>
          {threadId === null ? (
            <p className="mx-auto mt-6 max-w-xs text-center text-ac-small text-ac-muted">No messages yet. Write the first one below to start this conversation.</p>
          ) : latest.isPending ? (
            <div role="status" aria-label="Loading messages" className="flex flex-col gap-3">
              <Skeleton className="h-12 w-2/3" />
              <Skeleton className="ml-auto h-12 w-1/2" />
              <Skeleton className="h-12 w-3/5" />
            </div>
          ) : latest.isError && messages.length === 0 ? (
            <div role="alert" className="flex flex-col items-center gap-3 py-6 text-center">
              <p className="text-ac-small">We couldn’t load the messages.</p>
              <button type="button" onClick={() => void latest.refetch()} className={button.light}>
                Try again
              </button>
            </div>
          ) : messages.length === 0 ? (
            <p className="mx-auto mt-6 max-w-xs text-center text-ac-small text-ac-muted">No messages yet.</p>
          ) : (
            <>
              {cursor ? (
                <div className="mb-3 flex flex-col items-center gap-1">
                  <button type="button" onClick={() => void loadEarlier()} disabled={loadingOlder} aria-busy={loadingOlder || undefined} className={`${button.light} h-9 px-4 text-ac-caption`}>
                    {loadingOlder ? "Loading…" : "Load earlier messages"}
                  </button>
                  {olderError ? (
                    <p role="alert" className="text-ac-caption text-ac-danger">
                      We couldn’t load earlier messages. Please try again.
                    </p>
                  ) : null}
                </div>
              ) : null}
              {days.map((day) => (
                <section key={day.key} aria-label={day.label} className="mb-2">
                  <h4 className="sticky top-0 z-10 mx-auto my-2 w-fit rounded-full bg-ac-sunken px-3 py-1 text-ac-caption font-semibold text-ac-muted">{day.label}</h4>
                  <ol className="flex flex-col gap-1.5">
                    {day.items.map((m, i) => {
                      const mine = m.sender_id === meId;
                      const sameAsBefore = i > 0 && day.items[i - 1].sender_id === m.sender_id;
                      return (
                        <li key={m.id} className={`flex flex-col ${mine ? "items-end" : "items-start"} ${fresh.has(m.id) ? "sc-in" : ""}`}>
                          {!mine && !sameAsBefore ? <p className="mb-0.5 px-1 text-ac-caption font-semibold text-ac-muted">{m.sender_name}</p> : null}
                          {mine ? <span className="sr-only">You:</span> : sameAsBefore ? <span className="sr-only">{m.sender_name}:</span> : null}
                          <div className={`max-w-[85%] rounded-ac-row px-3.5 py-2 sm:max-w-[75%] ${mine ? "rounded-br-md bg-ac-brand text-ac-white" : "rounded-bl-md bg-ac-sunken text-ac-ink"}`}>
                            <p className="text-ac-small whitespace-pre-wrap [overflow-wrap:anywhere]">{m.body}</p>
                          </div>
                          <p className="mt-0.5 px-1 text-ac-caption text-ac-muted">
                            <time dateTime={m.created_at}>{clock(m.created_at)}</time>
                          </p>
                        </li>
                      );
                    })}
                  </ol>
                </section>
              ))}
            </>
          )}
        </div>
        {unseen > 0 ? (
          <button type="button" onClick={toBottom} className={`sc-pill press absolute bottom-3 left-1/2 inline-flex h-9 -translate-x-1/2 items-center gap-1.5 rounded-full bg-ac-ink px-4 text-ac-caption font-semibold text-ac-white shadow-ac-lifted ${focusRing}`}>
            <ArrowDown aria-hidden="true" className="size-4" />
            {unseen === 1 ? "1 new message" : "New messages"}
          </button>
        ) : null}
        <p aria-live="polite" className="sr-only">
          {heard}
        </p>
      </div>

      {readOnly ? (
        <p className="border-t border-ac-line bg-ac-sunken px-4 py-3 text-center text-ac-small text-ac-muted">Only the superadmin can post here.</p>
      ) : (
        <Composer
          thread={thread}
          onSent={() => {
            nearBottom.current = true;
          }}
        />
      )}
    </section>
  );
}

// ---- the whole view ------------------------------------------------------------------------------

/**
 * The conversations on the left and the open one on the right. Narrow (phones, and the sheet) shows
 * one at a time with a Back button. Used in the header window and on the Messages page.
 */
export function ChatView({ role, wideQuery = "(min-width: 768px)" }: { role: StaffRole; wideQuery?: string }) {
  const session = useSession();
  const meId = session.user?.id ?? null;
  const threads = useChatThreads();
  const wide = useWide(wideQuery);
  const [selected, setSelected] = useState<string | null>(null);

  // All admins first, then the rest in the server's order (newest activity first).
  const list = useMemo(() => {
    const items = threads.data?.items ?? [];
    return [...items.filter((t) => t.kind === "all_admins"), ...items.filter((t) => t.kind !== "all_admins")];
  }, [threads.data]);
  const current = list.find((t) => threadKey(t) === selected) ?? null;

  const listPane = threads.isPending ? (
    <div role="status" aria-label="Loading conversations" className="flex flex-col gap-2 p-3">
      <Skeleton className="h-14" />
      <Skeleton className="h-14" />
      <Skeleton className="h-14" />
    </div>
  ) : threads.isError && !threads.data ? (
    <div role="alert" className="flex flex-col items-start gap-3 p-4">
      <p className="text-ac-small">We couldn’t load the conversations.</p>
      <button type="button" onClick={() => void threads.refetch()} className={button.light}>
        Try again
      </button>
    </div>
  ) : (
    <ThreadList role={role} threads={list} selected={selected} onSelect={setSelected} />
  );

  if (!wide) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        {current ? <Conversation key={threadKey(current)} thread={current} role={role} meId={meId} onBack={() => setSelected(null)} /> : listPane}
      </div>
    );
  }
  return (
    <div className="flex h-full min-h-0">
      <div className="flex w-72 shrink-0 flex-col border-r border-ac-line">{listPane}</div>
      <div className="flex min-w-0 flex-1 flex-col">
        {current ? (
          <Conversation key={threadKey(current)} thread={current} role={role} meId={meId} />
        ) : (
          <div className="grid flex-1 place-items-center p-6">
            <Empty icon={MessagesSquare} title="Choose a conversation" body="Pick one on the left to read and reply." />
          </div>
        )}
      </div>
    </div>
  );
}
