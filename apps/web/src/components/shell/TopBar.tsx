"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { BrandTile } from "@/components/brand/Brand";
import { LogOutIcon } from "@/components/ui/icons";
import type { Role } from "@/lib/api/types";
import { Avatar } from "./Avatar";
import { CountBadge, withUnread } from "./CountBadge";
import { MessagesIcon, NotificationsIcon } from "./HeaderIcons";
import { MessagesPanel, NotificationsPanel } from "./HeaderPanels";
import { titleFor } from "./nav";

type Which = "messages" | "notifications" | "account";

const roundButton =
  "press inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-surface text-ink shadow-round transition-colors duration-(--motion-duration) ease-press hover:bg-accent-tint aria-expanded:bg-accent-tint";

/** Phones: a panel under the bar, full width. Desktop: a popover under its button that grows from it. */
const panelClass =
  "panel-pop z-40 origin-top-right rounded-[1.5rem] border border-card-edge bg-card-warm shadow-popover outline-none " +
  "max-lg:fixed max-lg:right-[max(0.75rem,env(safe-area-inset-right))] max-lg:left-[max(0.75rem,env(safe-area-inset-left))] max-lg:top-[calc(env(safe-area-inset-top)+var(--shell-topbar)+0.5rem)] max-lg:max-h-[70dvh] max-lg:overflow-y-auto " +
  "lg:absolute lg:top-full lg:right-0 lg:mt-3 lg:w-[22.5rem]";

/**
 * The top bar of the page area: the page title (desktop) or the wordmark (phones) on the left, and
 * round buttons on the right: Messages and Notifications (Notifications only for admins) and, on
 * phones, an avatar button with the account menu. One panel is open at a time. A panel opens with focus
 * inside it; Escape or a click outside closes it and focus goes back to its button; a route change
 * closes it. Nothing here calls the API: the panels take an `items` list that is empty for now.
 */
export function TopBar({
  role,
  name,
  email,
  roleLabel,
  onLogout,
  loggingOut,
  unread,
  photoUrl,
  notificationsPanel,
}: {
  role: Role;
  name: string;
  /** The person's profile photo, if they have one (job seekers only for now). */
  photoUrl?: string | null;
  email: string;
  roleLabel: string;
  onLogout: () => void;
  loggingOut: boolean;
  /** Unread counts for the two buttons. Job seekers get their unread announcements on the bell. */
  unread?: { messages?: number; notifications?: number };
  /** What the bell opens. Job seekers get their announcements; everyone else the empty notifications panel. */
  notificationsPanel?: React.ReactNode;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState<Which | null>(null);
  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    setOpen(null);
  }

  const triggers = useRef<Partial<Record<Which, HTMLButtonElement | null>>>({});
  const panel = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    panel.current?.focus({ preventScroll: true });

    const close = (returnFocus: boolean) => {
      const wasInside = panel.current?.contains(document.activeElement) ?? false;
      setOpen(null);
      if (returnFocus || wasInside) triggers.current[open]?.focus({ preventScroll: true });
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close(true);
    };
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target?.closest(`[data-panel-root="${open}"]`)) return;
      close(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  /** A round button with its panel. A plain function, not a component, so the buttons keep their identity (and focus) between renders. */
  function slot(which: Which, label: string, icon: React.ReactNode, content: React.ReactNode, visibility = "") {
    const isOpen = open === which;
    const domed = which !== "account";
    const count = which === "messages" ? unread?.messages : which === "notifications" ? unread?.notifications : undefined;
    return (
      <div key={which} data-panel-root={which} className={`relative ${visibility}`}>
        <button
          type="button"
          ref={(node) => {
            triggers.current[which] = node;
          }}
          // The avatar shows initials, so its name comes from hidden text (an aria-label that left out the visible letters would not match what is drawn).
          aria-label={domed ? withUnread(label, count) : undefined}
          aria-expanded={isOpen}
          aria-controls={`panel-${which}`}
          onClick={() => setOpen(isOpen ? null : which)}
          className={domed ? "hb" : roundButton}
        >
          {icon}
          {domed ? <CountBadge count={count ?? 0} /> : null}
          {which === "account" ? <span className="sr-only">{label}</span> : null}
        </button>
        {isOpen ? (
          <div ref={panel} id={`panel-${which}`} role="dialog" aria-label={label} tabIndex={-1} className={panelClass}>
            <span
              aria-hidden="true"
              className="absolute -top-1.5 right-[1.125rem] hidden size-3 rotate-45 rounded-tl-[3px] border-t border-l border-card-edge bg-card-warm lg:block"
            />
            {content}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <header className="sticky top-0 z-30 bg-cream pt-[env(safe-area-inset-top)] lg:static lg:bg-transparent">
      <div className="mx-auto flex h-(--shell-topbar) w-full max-w-shell items-center justify-between gap-3 px-4 md:px-6 lg:h-auto lg:px-10 lg:pt-6 lg:pb-2">
        <p className="hidden min-w-0 truncate text-headline font-bold lg:block">{titleFor(role, pathname)}</p>
        <Link href="/" aria-label="Apptitude home" className="flex min-h-touch items-center lg:hidden">
          <BrandTile size={36} />
        </Link>

        <div className="flex items-center gap-3">
          {role !== "admin" && role !== "superadmin" ? slot("messages", "Messages", <MessagesIcon />, <MessagesPanel role={role} />) : null}
          {slot("notifications", "Notifications", <NotificationsIcon />, notificationsPanel ?? <NotificationsPanel />)}
          {slot(
            "account",
            "Account menu",
            <Avatar name={name} src={photoUrl} className="size-9" />,
            <div className="flex flex-col gap-4 p-5">
              <div className="flex items-center gap-3">
                <Avatar name={name} src={photoUrl} className="size-11" />
                <div className="min-w-0 flex-1">
                  <p dir="auto" className="truncate font-bold">
                    {name}
                  </p>
                  <p className="truncate text-small text-ink-soft">{roleLabel}</p>
                  <p className="truncate text-small text-ink-soft">{email}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={onLogout}
                disabled={loggingOut}
                aria-busy={loggingOut || undefined}
                className="press inline-flex min-h-touch items-center justify-center gap-2 rounded-pill bg-accent-tint font-semibold text-accent-strong hover:bg-hairline disabled:cursor-not-allowed disabled:opacity-60"
              >
                <LogOutIcon className="size-4" />
                Log out
              </button>
            </div>,
            "lg:hidden",
          )}
        </div>
      </div>
    </header>
  );
}
