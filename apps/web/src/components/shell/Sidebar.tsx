"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogOutIcon, PanelLeftIcon } from "@/components/ui/icons";
import type { Role } from "@/lib/api/types";
import { Avatar } from "./Avatar";
import { isActive, NAV, type NavItem } from "./nav";

/** A row is 56px tall with a 10px gap, so the active pill sits at index x 66px. */
const PITCH = 66;

const place = (i: number) => ({ "--i": i }) as React.CSSProperties;

/** The tooltip that shows beside an icon in the rail (and beside Log out). Hidden from screen readers: the name is on the control. */
function Tip({ children, rail = false }: { children: React.ReactNode; rail?: boolean }) {
  return (
    <span aria-hidden="true" className={`sb-tip${rail ? " sb-tip-rail" : ""}`}>
      {children}
    </span>
  );
}

/** The 40px glossy dark squircle in front of a label; the active one is blue with a soft glow. */
function NavTile({ active, dim = false, children }: { active: boolean; dim?: boolean; children: React.ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className={`relative flex size-10 shrink-0 items-center justify-center rounded-squircle text-on-sidebar transition-transform duration-(--motion-duration) ease-press group-hover:-translate-y-px ${
        active
          ? "bg-linear-to-b from-tile-blue-from to-tile-blue-to shadow-tile-glow"
          : "bg-linear-to-b from-tile-dark-from to-tile-dark-to shadow-tile-dark"
      } ${dim ? "opacity-60" : ""}`}
    >
      {/* Hover: a soft light fades in over the tile (opacity only). */}
      <span className="absolute inset-0 rounded-[inherit] bg-on-sidebar/14 opacity-0 transition-opacity duration-(--motion-duration) ease-press group-hover:opacity-100" />
      <span className="relative flex">{children}</span>
    </span>
  );
}

const row = "group relative z-10 flex h-14 items-center gap-3 rounded-nav pr-2 pl-2 text-[1.0625rem] font-medium";

function RealItem({ item, active, i }: { item: NavItem; active: boolean; i: number }) {
  const { Icon, label, href } = item;
  return (
    <li style={place(i)} className="sb-in sb-tip-host relative">
      <Link
        href={href!}
        aria-current={active ? "page" : undefined}
        className={`press ${row} transition-colors duration-(--motion-duration) ease-press ${
          active ? "text-on-sidebar" : "text-on-sidebar-soft hover:bg-sidebar-raised/70 hover:text-on-sidebar"
        }`}
      >
        <NavTile active={active}>
          <Icon width={20} height={20} strokeWidth={2} />
        </NavTile>
        <span className="sb-fade min-w-0 flex-1 truncate transition-transform duration-(--motion-duration) ease-press group-hover:translate-x-0.5">
          {label}
        </span>
      </Link>
      <Tip rail>{label}</Tip>
    </li>
  );
}

function SoonItem({ item, i }: { item: NavItem; i: number }) {
  const { Icon, label } = item;
  return (
    <li style={place(i)} className="sb-in sb-tip-host relative">
      {/* Not a link: the page does not exist yet. */}
      <div aria-disabled="true" className={`${row} text-sidebar-muted`}>
        <NavTile active={false} dim>
          <Icon width={20} height={20} strokeWidth={2} />
        </NavTile>
        <span className="sb-fade min-w-0 flex-1 truncate">{label}</span>
      </div>
      <Tip rail>{label} · Soon</Tip>
    </li>
  );
}

/**
 * The floating dark sidebar (1024px and up): header (monogram, wordmark, collapse button), the role's
 * real places, a COMING SOON group, and one row for the person with an icon-only Log out. It lives in
 * the layout, so it never re-animates when the page changes; one pill slides to the active item.
 * Collapsed, it is an 84px icon rail: labels fade, nothing wraps, every icon has a tooltip.
 */
export function Sidebar({
  role,
  roleLabel,
  name,
  collapsed,
  onToggle,
  onLogout,
  loggingOut,
}: {
  role: Role;
  roleLabel: string;
  name: string;
  collapsed: boolean;
  onToggle: () => void;
  onLogout: () => void;
  loggingOut: boolean;
}) {
  const pathname = usePathname();
  const items = NAV[role];
  const real = items.filter((item) => item.href);
  const soon = items.filter((item) => !item.href);
  const activeIndex = real.findIndex((item) => isActive(item, pathname));
  const toggleLabel = collapsed ? "Expand sidebar" : "Collapse sidebar";

  return (
    <aside
      aria-label="Sidebar"
      data-collapsed={collapsed}
      className="sb sticky top-0 hidden h-dvh shrink-0 self-start py-(--shell-inset) pl-(--shell-inset) lg:block"
    >
      <div className="sb-panel flex h-full w-full flex-col rounded-shell bg-sidebar p-3.5 text-on-sidebar">
        {/* Header: glossy monogram and wordmark; the collapse button slides to the monogram's place in the rail. */}
        <div className="relative h-14 shrink-0">
          <span
            aria-hidden="true"
            className="sb-mono absolute top-2 left-2 flex size-10 items-center justify-center rounded-squircle bg-linear-to-b from-surface to-hairline font-editorial text-[1.5rem] leading-none text-hero shadow-tile-dark"
          >
            A
          </span>
          <span className="sb-fade absolute top-2 left-[3.75rem] flex h-10 items-center">
            <span className="text-headline font-semibold tracking-tight">Apptitude</span>
          </span>
          <Link href="/" aria-label="Apptitude home" aria-hidden={collapsed || undefined} tabIndex={collapsed ? -1 : 0} className="sb-fade sb-home absolute top-2 left-2 h-10 w-[10.25rem] rounded-squircle" />
          <div className="sb-toggle sb-tip-host absolute top-2 left-2">
            <button
              type="button"
              onClick={onToggle}
              aria-expanded={!collapsed}
              aria-controls="sidebar-nav"
              aria-label={toggleLabel}
              className="press flex size-11 -translate-x-0.5 -translate-y-0.5 items-center justify-center rounded-squircle bg-linear-to-b from-tile-dark-from to-tile-dark-to text-on-sidebar shadow-tile-dark transition-opacity duration-(--motion-duration) ease-press hover:opacity-90"
            >
              <PanelLeftIcon width={20} height={20} strokeWidth={2} />
            </button>
            <Tip>{toggleLabel}</Tip>
          </div>
        </div>

        <nav id="sidebar-nav" aria-label="Main" className="sb-nav -mx-1 mt-1 min-h-0 flex-1 px-1">
          <p className="sb-fade mb-2 truncate px-2 text-[0.75rem] font-semibold tracking-[0.14em] text-sidebar-muted uppercase" title={roleLabel}>
            {roleLabel}
          </p>
          <ul className="relative flex flex-col gap-2.5">
            <li
              aria-hidden="true"
              className="sb-pill pointer-events-none absolute inset-x-0 top-0 h-14 rounded-nav bg-sidebar-raised"
              style={{ transform: `translateY(${Math.max(activeIndex, 0) * PITCH}px)`, opacity: activeIndex < 0 ? 0 : 1 }}
            />
            {real.map((item, n) => (
              <RealItem key={item.id} item={item} active={n === activeIndex} i={n} />
            ))}
          </ul>

          {soon.length > 0 ? (
            <>
              <p className="sb-fade mt-5 mb-2 truncate px-2 text-[0.75rem] font-semibold tracking-[0.14em] text-sidebar-muted uppercase">
                Coming soon
              </p>
              <ul className="flex flex-col gap-2.5">
                {soon.map((item, n) => (
                  <SoonItem key={item.id} item={item} i={real.length + n} />
                ))}
              </ul>
            </>
          ) : null}
        </nav>

        {/* The person: avatar, truncated name and role, and an icon-only Log out. In the rail the button drops under the avatar. */}
        <div className="sb-user relative mt-3 shrink-0">
          <Avatar name={name} className="sb-avatar absolute top-0.5 left-2 size-10 ring-2 ring-on-sidebar/30" />
          <div className="sb-fade absolute top-0 left-[3.75rem] flex h-11 w-[7.75rem] flex-col justify-center">
            <p dir="auto" title={name} className="truncate font-semibold">
              {name}
            </p>
            <p title={roleLabel} className="truncate text-small text-sidebar-muted">
              {roleLabel}
            </p>
          </div>
          <div className="sb-logout sb-tip-host absolute top-0 left-0">
            <button
              type="button"
              onClick={onLogout}
              disabled={loggingOut}
              aria-busy={loggingOut || undefined}
              aria-label="Log out"
              className="press flex size-11 items-center justify-center rounded-full bg-on-sidebar/10 text-on-sidebar transition-colors duration-(--motion-duration) ease-press hover:bg-on-sidebar/18 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <LogOutIcon width={20} height={20} strokeWidth={2} />
            </button>
            <Tip>Log out</Tip>
          </div>
        </div>
      </div>
    </aside>
  );
}
