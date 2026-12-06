"use client";

import { Bell, LogOut } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { NotificationsPanel } from "@/components/shell/HeaderPanels";
import { initialsOf } from "@/components/shell/initials";
import { Icon3D } from "./Icon3D";

/** Closes a menu on an outside press or Escape, and gives focus back to its button on Escape. */
export function useDismiss(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      onClose();
      ref.current?.querySelector<HTMLButtonElement>("button[aria-expanded]")?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);
  return ref;
}

const popover = "ac-pop absolute right-0 top-full z-40 mt-2 rounded-ac-control border border-ac-line bg-ac-surface p-2 shadow-ac-lifted";

/** The round bell: a paper 3D tile in a 44px target. Opens the notifications panel. */
export function RoundBell() {
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label="Notifications"
        aria-expanded={open}
        aria-controls="ac-panel-notifications"
        onClick={() => setOpen((v) => !v)}
        className="grid size-11 place-items-center rounded-ac-row"
      >
        <Icon3D icon={Bell} tone={open ? "ember" : "paper"} />
      </button>
      {open ? (
        <div id="ac-panel-notifications" role="dialog" aria-label="Notifications" className={`${popover} w-80 max-w-[calc(100vw-2rem)]`}>
          <NotificationsPanel />
        </div>
      ) : null}
    </div>
  );
}

export function AdminAvatar({ name, size = 40, ring = false }: { name: string; size?: number; ring?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center rounded-full bg-ac-brand text-ac-small font-semibold text-ac-white ${ring ? "ring-2 ring-ac-white/25" : ""}`}
      style={{ width: size, height: size }}
    >
      {initialsOf(name)}
    </span>
  );
}

/** The account menu: the person's name and role, and Log out. In the rail it opens to the right. */
export function AccountMenu({
  name,
  roleLabel,
  onLogout,
  loggingOut,
  placement,
}: {
  name: string;
  roleLabel: string;
  onLogout: () => void;
  loggingOut: boolean;
  placement: "rail" | "down";
}) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const rail = placement === "rail";
  return (
    <div ref={ref} className={`relative ${rail ? "w-full" : ""}`}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`flex min-h-11 items-center ${rail ? "w-full gap-3 rounded-ac-row p-0.5 hover:bg-ac-white/10" : "rounded-full p-0.5 hover:bg-ac-sunken"}`}
      >
        <span className="sr-only">Account menu, {name}</span>
        <AdminAvatar name={name} size={rail ? 40 : 36} ring={rail} />
        {rail ? (
          <span aria-hidden="true" className="ac-rail-name min-w-0 text-left">
            <span className="block truncate text-ac-small font-semibold text-ac-white">{name}</span>
            <span className="block truncate text-ac-caption text-ac-white/80">{roleLabel}</span>
          </span>
        ) : null}
      </button>
      {open ? (
        <div role="menu" aria-label="Account" className={`ac-pop absolute z-40 w-64 max-w-[calc(100vw-2rem)] rounded-ac-control border border-ac-line bg-ac-surface p-2 shadow-ac-lifted ${rail ? "bottom-0 left-full ml-3" : "right-0 top-full mt-2"}`}>
          <div className="border-b border-ac-line px-3 py-2">
            <p className="truncate text-ac-small font-semibold">{name}</p>
            <p className="truncate text-ac-caption text-ac-muted">{roleLabel}</p>
          </div>
          <button
            role="menuitem"
            type="button"
            disabled={loggingOut}
            onClick={onLogout}
            className="mt-1 flex min-h-11 w-full items-center gap-3 rounded-ac-item px-3 py-2 text-left text-ac-small text-ac-danger hover:bg-ac-danger-soft disabled:opacity-60"
          >
            <LogOut className="size-4" aria-hidden="true" /> {loggingOut ? "Logging out…" : "Log out"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
