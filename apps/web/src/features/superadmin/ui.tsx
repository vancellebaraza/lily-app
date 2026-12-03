"use client";

import type { LucideIcon } from "lucide-react";
import { ArrowDownRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Icon3D, type Icon3DTone } from "@/components/admin-shell/Icon3D";
import type { ActionTone } from "./audit";
import type { BarRow } from "./overview";

/*
 * The superadmin pages' shared look, taken from the Overview: big cards, small number tiles, pill controls,
 * wide flat bars, a segmented switch, skeletons and empty states. Every colour and size is a theme token
 * (styles/admin-theme.css).
 */

export const cardFlat = "ac-print-block rounded-ac-card border border-ac-line bg-ac-surface shadow-ac-resting";
export const card = `${cardFlat} p-5 sm:p-6`;
export const pill = "h-11 rounded-full border border-ac-line-strong bg-ac-surface text-ac-small text-ac-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ac-ink";
const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ac-ink";
export const button = {
  dark: `press inline-flex h-11 items-center justify-center gap-2 rounded-full bg-ac-ink px-5 text-ac-small font-semibold text-ac-white transition-colors hover:bg-ac-black disabled:cursor-not-allowed disabled:opacity-60 ${focus}`,
  brand: `press inline-flex h-11 items-center justify-center gap-2 rounded-full bg-ac-brand px-5 text-ac-small font-semibold text-ac-white transition-colors hover:bg-ac-brand-strong disabled:cursor-not-allowed disabled:opacity-60 ${focus}`,
  light: `press inline-flex h-11 items-center justify-center gap-2 rounded-full border border-ac-line-strong bg-ac-surface px-5 text-ac-small font-semibold text-ac-ink transition-colors hover:bg-ac-sunken disabled:cursor-not-allowed disabled:opacity-60 ${focus}`,
  danger: `press inline-flex h-11 items-center justify-center gap-2 rounded-full bg-ac-danger px-5 text-ac-small font-semibold text-ac-white transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60 ${focus}`,
  dangerQuiet: `press inline-flex h-11 items-center justify-center gap-2 rounded-full border border-ac-danger/40 bg-ac-surface px-5 text-ac-small font-semibold text-ac-danger transition-colors hover:bg-ac-danger-soft disabled:cursor-not-allowed disabled:opacity-60 ${focus}`,
  quiet: `press inline-flex h-11 items-center justify-center gap-2 rounded-full px-4 text-ac-small font-semibold text-ac-muted transition-colors hover:bg-ac-sunken hover:text-ac-ink ${focus}`,
};
export const field = `${pill} w-full px-4 text-ac-body sm:text-ac-small placeholder:text-ac-faint focus:border-ac-brand-ink`;

/** The page heading: serif title, a plain line under it, and the page's buttons on the right. */
export function PageHeader({ title, lead, actions }: { title: string; lead?: string; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 pb-1">
      <div className="min-w-0">
        <h1 className="ac-serif text-ac-display">{title}</h1>
        {lead ? <p className="mt-1 text-ac-small text-ac-muted">{lead}</p> : null}
      </div>
      {actions ? <div className="ac-no-print flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function CardTitle({ icon, tone, title, hint, aside, id }: { icon: LucideIcon; tone: Icon3DTone; title: string; hint?: string; aside?: React.ReactNode; id: string }) {
  return (
    <div className="mb-4 flex items-start gap-3">
      <Icon3D icon={icon} tone={tone} />
      <div className="min-w-0 flex-1">
        <h2 id={id} className="text-ac-lead font-semibold">
          {title}
        </h2>
        {hint ? <p className="text-ac-small text-ac-muted">{hint}</p> : null}
      </div>
      {aside}
    </div>
  );
}

/** Nothing to show: a quiet box with an icon tile and one short line (and an optional second). */
export function Empty({ title, body, icon }: { title: string; body?: string; icon?: LucideIcon }) {
  return (
    <div role="status" className="flex flex-col items-center gap-2 rounded-ac-row bg-ac-sunken px-4 py-8 text-center">
      {icon ? <Icon3D icon={icon} tone="paper" /> : null}
      <p className="text-ac-small font-semibold">{title}</p>
      {body ? <p className="max-w-sm text-ac-small text-ac-muted">{body}</p> : null}
    </div>
  );
}

export function Skeleton({ className }: { className: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-ac-row bg-ac-sunken motion-reduce:animate-none ${className}`} />;
}

/** A capsule of choices with a dark active pill: the period switch, the status filter. */
export function Segmented<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="ac-no-print inline-flex max-w-full overflow-x-auto rounded-full bg-ac-sunken p-1">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={`h-11 shrink-0 rounded-full px-4 text-ac-small font-medium transition-colors sm:h-9 ${focus} ${value === o.value ? "bg-ac-brand text-ac-white" : "text-ac-muted hover:text-ac-ink"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ---- Number tiles -------------------------------------------------------------------------------------- */

export type Tile = { key: string; label: string; value: number | undefined; note?: string; href?: string; gold?: boolean };

/** `compact` is for print: smaller numbers, so five tiles fit across an A4 page. */
export function Tiles({ tiles, fetching = false, columns = "grid-cols-2 md:grid-cols-3 xl:grid-cols-5", label = "Key numbers", links = true, compact = false }: { tiles: Tile[]; fetching?: boolean; columns?: string; label?: string; links?: boolean; compact?: boolean }) {
  return (
    <ul aria-label={label} className={`ac-print-block grid gap-3 ${columns}`}>
      {tiles.map((t) => {
        const body = (
          <>
            <p className={`text-ac-small ${t.gold ? "text-ac-ink" : "text-ac-muted"}`}>{t.label}</p>
            <div className="mt-3 flex items-end justify-between gap-2">
              <span className={`ac-serif ${compact ? "text-ac-heading" : "text-ac-display"} leading-none tabular-nums ${fetching ? "opacity-60" : ""}`}>{t.value === undefined ? "–" : t.value.toLocaleString("en-KE")}</span>
            </div>
            {t.note ? <p className={`mt-2 text-ac-caption ${t.gold ? "text-ac-ink" : "text-ac-muted"}`}>{t.note}</p> : null}
          </>
        );
        const link = links && t.href;
        const cls = `block h-full rounded-ac-tile border ${compact ? "p-3" : "p-4"} shadow-ac-resting transition-[transform,box-shadow] duration-200 motion-reduce:transition-none ${
          t.gold ? "border-ac-gold/25 bg-ac-gold-fill" : "border-ac-line bg-ac-surface"
        } ${link ? "hover:-translate-y-0.5 hover:shadow-ac-raised motion-reduce:hover:translate-y-0" : ""}`;
        return (
          <li key={t.key}>
            {link ? (
              <Link href={t.href!} className={`${cls} ${focus}`}>
                {body}
              </Link>
            ) : (
              <div className={cls}>{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/* ---- Wide bars ----------------------------------------------------------------------------------------- */

/** Bars grow from the left on first paint (width, so the round end keeps its shape). Not when printing. */
function useGrown(still: boolean) {
  const [grown, setGrown] = useState(still);
  useEffect(() => {
    if (still) return;
    const id = requestAnimationFrame(() => setGrown(true));
    return () => cancelAnimationFrame(id);
  }, [still]);
  return grown;
}

const rowGrid = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 sm:grid-cols-[9.5rem_minmax(0,1fr)_8.5rem]";

export function Bars({ rows, caption, fetching, note, still = false }: { rows: BarRow[]; caption: string; fetching?: boolean; note?: (row: BarRow, i: number) => React.ReactNode; still?: boolean }) {
  const grown = useGrown(still);
  return (
    <>
      <table className="sr-only">
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Group</th>
            <th scope="col">Count</th>
            <th scope="col">Percent</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <th scope="row">{r.label}</th>
              <td>{r.count}</td>
              <td>{r.percent}%</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div aria-hidden="true" className={`flex flex-col transition-opacity motion-reduce:transition-none ${fetching ? "opacity-60" : ""}`}>
        {rows.map((r, i) => (
          <div key={r.key}>
            {i > 0 ? (note?.(r, i) ?? <div className="h-4" />) : null}
            <div className={rowGrid}>
              <span className="min-w-0 text-ac-small font-medium sm:col-start-1 sm:row-start-1">{r.label}</span>
              <p className="flex items-baseline justify-end gap-1.5 text-right tabular-nums sm:col-start-3 sm:row-start-1">
                <span className="text-ac-lead font-semibold">{r.count.toLocaleString("en-KE")}</span>
                <span className="text-ac-small text-ac-muted">{r.percent}%</span>
              </p>
              <div className="ac-bar-track col-span-2 row-start-2 h-4 rounded-full bg-ac-sunken sm:col-span-1 sm:col-start-2 sm:row-start-1">
                <div
                  className={`h-full min-w-1 rounded-full motion-safe:transition-[width] motion-safe:ease-(--ease-ac-calm) ${
                    r.count === 0 ? "bg-ac-line-strong" : r.tone === "gold" ? "bg-ac-gold-fill" : "bg-ac-brand"
                  }`}
                  style={{ width: grown ? `${Math.round(r.share * 1000) / 10}%` : "0%", transitionDuration: still ? "0ms" : "320ms", transitionDelay: grown && !still ? `${i * 50}ms` : "0ms" }}
                />
              </div>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

export function Badge({ children }: { children: React.ReactNode }) {
  return <span className="rounded-full bg-ac-sunken px-2.5 py-0.5 text-ac-caption font-medium text-ac-muted">{children}</span>;
}

export function WideCard({ id, title, badge, children }: { id: string; title: string; badge: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className={card}>
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id={id} className="text-ac-lead font-semibold">
          {title}
        </h2>
        <Badge>{badge}</Badge>
      </div>
      {children}
    </section>
  );
}

/** The note between two bar rows. The strong one gets the soft yellow. */
export function ShareChip({ text, strong }: { text: string; strong: boolean }) {
  return (
    <div className="py-1.5 sm:pl-[10.5rem]">
      <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-ac-caption tabular-nums ${strong ? "bg-ac-gold-soft font-medium text-ac-ink" : "bg-ac-sunken text-ac-muted"}`}>
        <ArrowDownRight className="size-3.5" aria-hidden="true" />
        {text}
      </span>
    </div>
  );
}

/* ---- Pills --------------------------------------------------------------------------------------------- */

const TONES: Record<ActionTone, string> = {
  brand: "bg-ac-brand-soft text-ac-brand-ink",
  ok: "bg-ac-ok-soft text-ac-ok",
  danger: "bg-ac-danger-soft text-ac-danger",
  gold: "bg-ac-gold-soft text-ac-gold",
  neutral: "bg-ac-sunken text-ac-muted",
};

/** A small coloured label. The words always say the same thing as the colour. */
export function TonePill({ tone, children }: { tone: ActionTone; children: React.ReactNode }) {
  return <span className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-ac-caption font-semibold ${TONES[tone]}`}>{children}</span>;
}

export function Initials({ name, size = 36 }: { name: string; size?: number }) {
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
  return (
    <span aria-hidden="true" className="grid shrink-0 place-items-center rounded-full bg-ac-brand-soft text-ac-caption font-semibold text-ac-brand-ink" style={{ width: size, height: size }}>
      {letters || "?"}
    </span>
  );
}

/* ---- Width, dialogs and menus --------------------------------------------------------------------------- */

/** True from 768px up. Without matchMedia (tests, very old browsers) it counts as wide. */
export function useWide(query = "(min-width: 768px)"): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window.matchMedia !== "function") return () => {};
      const m = window.matchMedia(query);
      m.addEventListener?.("change", onChange);
      return () => m.removeEventListener?.("change", onChange);
    },
    () => (typeof window.matchMedia === "function" ? window.matchMedia(query).matches : true),
    () => true,
  );
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * A dialog over the page. `side` slides a panel in from the right (a sheet from the bottom on phones);
 * otherwise a centred card. Focus moves in, Tab stays inside, Escape and the backdrop close it, and focus
 * goes back to whatever opened it.
 */
export function Modal({
  labelledBy,
  onClose,
  side = false,
  role = "dialog",
  initialFocus,
  children,
}: {
  labelledBy: string;
  onClose: () => void;
  side?: boolean;
  role?: "dialog" | "alertdialog";
  initialFocus?: React.RefObject<HTMLElement | null>;
  children: React.ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    // The given element, else the first field (a form opens ready to type), else the first control.
    const first = initialFocus?.current ?? panel.current?.querySelector<HTMLElement>("input:not([disabled]), select:not([disabled]), textarea:not([disabled])") ?? panel.current?.querySelector<HTMLElement>(FOCUSABLE) ?? panel.current;
    first?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, [initialFocus]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.stopPropagation();
      close.current();
      return;
    }
    if (e.key !== "Tab" || !panel.current) return;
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
    <div data-area="admin" className="fixed inset-0 z-50 font-ac-sans text-ac-ink" onKeyDown={onKeyDown}>
      <div aria-hidden="true" className="ac-fade-in absolute inset-0 bg-ac-ink/40" onClick={() => close.current()} />
      <div
        ref={panel}
        role={role}
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className={
          side
            ? "ac-sheet-in absolute inset-x-0 bottom-0 max-h-[92dvh] overflow-y-auto rounded-t-ac-card bg-ac-surface p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-ac-lifted outline-none sm:inset-y-0 sm:right-0 sm:left-auto sm:max-h-none sm:w-[28rem] sm:rounded-none sm:rounded-l-ac-card sm:p-7"
            : "ac-pop-in absolute top-1/2 left-1/2 max-h-[90dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-ac-card border border-ac-line bg-ac-surface p-6 shadow-ac-lifted outline-none"
        }
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** A "…" button that opens a short list of actions under it. Arrow keys move, Escape closes. */
export function ActionMenu({ label, items }: { label: string; items: { label: string; danger?: boolean; onSelect: () => void }[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  function onKeyDown(e: React.KeyboardEvent) {
    const items = [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") {
      setOpen(false);
      trigger.current?.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      items[(i + 1) % items.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      items[(i - 1 + items.length) % items.length]?.focus();
    }
  }
  return (
    <div ref={box} className="relative" onKeyDown={onKeyDown}>
      <button
        ref={trigger}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`grid size-11 place-items-center rounded-full text-ac-muted transition-colors hover:bg-ac-sunken hover:text-ac-ink ${focus}`}
      >
        <span aria-hidden="true" className="text-ac-lead leading-none font-semibold">
          …
        </span>
      </button>
      {open ? (
        <div role="menu" aria-label={label} className="ac-pop-in absolute top-full right-0 z-30 mt-1 w-44 rounded-ac-control border border-ac-line bg-ac-surface p-1 shadow-ac-lifted">
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              tabIndex={-1}
              onClick={() => {
                setOpen(false);
                it.onSelect();
              }}
              className={`flex min-h-11 w-full items-center rounded-ac-item px-3 text-left text-ac-small font-medium hover:bg-ac-sunken focus:bg-ac-sunken focus:outline-none ${it.danger ? "text-ac-danger" : "text-ac-ink"}`}
            >
              {it.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
