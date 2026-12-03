"use client";

import { Maximize2, MessagesSquare, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon3D } from "@/components/admin-shell/Icon3D";
import { button, useWide } from "@/features/superadmin/ui";
import type { Role } from "@/lib/api";
import { ChatView } from "./ChatView";
import { useChatUnread } from "./useStaffChat";
import "./staffchat.css";

type StaffRole = Extract<Role, "admin" | "superadmin">;

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The count on the icon: hidden at 0, "9+" above 9, pops once when it goes up. The button's name carries it. */
function Badge({ count }: { count: number }) {
  const [previous, setPrevious] = useState(count);
  const [pops, setPops] = useState(0);
  if (count !== previous) {
    setPrevious(count);
    if (count > previous) setPops(pops + 1);
  }
  if (count <= 0) return null;
  return (
    <span key={pops} aria-hidden="true" data-pop={pops > 0 || undefined} className="sc-badge">
      {count > 9 ? "9+" : count}
    </span>
  );
}

/**
 * The chat window. Desktop: a panel under the header icon; a press outside or Escape closes it.
 * Phones: a full screen sheet that keeps focus inside until it is closed.
 */
function ChatWindow({ role, onClose, trigger }: { role: StaffRole; onClose: () => void; trigger: React.RefObject<HTMLButtonElement | null> }) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const wide = useWide("(min-width: 1024px)");
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    const opener = trigger.current;
    panel.current?.focus({ preventScroll: true });
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (panel.current?.contains(target) || opener?.contains(target)) return;
      close.current();
    };
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      opener?.focus({ preventScroll: true });
    };
  }, [trigger]);

  // The sheet covers the page on phones, so the page behind must not scroll.
  useEffect(() => {
    if (wide) return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
    };
  }, [wide]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.stopPropagation();
      close.current();
      return;
    }
    if (wide || e.key !== "Tab" || !panel.current) return;
    const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (items.length === 0) return;
    const [a, z] = [items[0], items[items.length - 1]];
    if (e.shiftKey && document.activeElement === a) {
      e.preventDefault();
      z.focus();
    } else if (!e.shiftKey && document.activeElement === z) {
      e.preventDefault();
      a.focus();
    }
  }

  return createPortal(
    <div data-area="admin" className="font-ac-sans text-ac-ink">
      <div
        ref={panel}
        role="dialog"
        aria-modal={wide ? undefined : true}
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="sc-window fixed inset-0 z-50 flex flex-col bg-ac-surface pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] outline-none lg:inset-auto lg:top-20 lg:right-6 lg:h-[min(40rem,calc(100dvh-7rem))] lg:w-[min(52rem,calc(100vw-3rem))] lg:overflow-hidden lg:rounded-ac-card lg:border lg:border-ac-line lg:p-0 lg:shadow-ac-lifted"
      >
        <div className="flex items-center gap-2 border-b border-ac-line py-2 pr-2 pl-4">
          <h2 id={titleId} className="min-w-0 flex-1 truncate text-ac-lead font-semibold">
            Messages
          </h2>
          <Link href={`/${role}/messages`} onClick={() => close.current()} className={`${button.quiet} h-11 px-3`}>
            <Maximize2 aria-hidden="true" className="size-4" />
            <span className="max-sm:sr-only">Open full page</span>
          </Link>
          <button type="button" onClick={() => close.current()} className={`${button.quiet} size-11 shrink-0 px-0!`}>
            <X aria-hidden="true" className="size-5" />
            <span className="sr-only">Close messages</span>
          </button>
        </div>
        <div className="min-h-0 flex-1">
          <ChatView role={role} wideQuery="(min-width: 1024px)" />
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** The round chat icon in the console header, next to the bell. */
export function ChatButton({ role }: { role: StaffRole }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    if (open) setOpen(false);
  }
  // The Messages page shows the chat itself, so the count polls quickly there too.
  const onPage = pathname === `/${role}/messages`;
  const count = useChatUnread(true, open || onPage);
  const trigger = useRef<HTMLButtonElement>(null);

  return (
    <div className="relative">
      <button
        ref={trigger}
        type="button"
        aria-label={count > 0 ? `Messages, ${count} unread` : "Messages"}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((v) => !v)}
        className="press relative grid size-11 place-items-center rounded-ac-row focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ac-ink"
      >
        <Icon3D icon={MessagesSquare} tone={open ? "ember" : "paper"} />
        <Badge count={count} />
      </button>
      {open ? <ChatWindow role={role} trigger={trigger} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}
