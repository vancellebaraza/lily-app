"use client";

import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { ADMIN_NAV, isActiveAdmin, type AdminNavItem, type AdminRole } from "./adminNav";
import { ChatButton } from "@/features/staffchat/ChatButton";
import { AccountMenu, RoundBell } from "./HeaderTools";
import { BrandTile } from "@/components/brand/Brand";
import { Icon3D } from "./Icon3D";

type Props = {
  role: AdminRole;
  name: string;
  roleLabel: string;
  onLogout: () => void;
  loggingOut: boolean;
  notice?: React.ReactNode;
  children: React.ReactNode;
};

const STORAGE_KEY = "lily-sidebar-collapsed"; // the same choice as the other roles' sidebar
const WIDE = "(min-width: 1280px)";
const subscribeWide = (cb: () => void) => {
  const m = window.matchMedia(WIDE);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};
const useWide = () => useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches, () => false);

/** "1" collapsed, "0" open, null when the person has not chosen (then: open from 1280px). */
function readChoice(): boolean | null {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    return v === null ? null : v === "1";
  } catch {
    return null;
  }
}


function RailItem({ item, active }: { item: AdminNavItem; active: boolean }) {
  const body = (
    <>
      <span className="relative shrink-0">
        <Icon3D icon={item.icon} tone={active ? "ember" : "ink"} className="transition-transform duration-200 group-hover:-translate-y-0.5 group-focus-visible:-translate-y-0.5" />
      </span>
      <span aria-hidden="true" className={`ac-rail-label text-ac-body font-medium ${active ? "text-ac-white" : "text-ac-white/85"}`}>
        {item.label}
      </span>
      {!item.href ? (
        <span aria-hidden="true" className="ac-rail-label ml-auto mr-2 rounded-full bg-ac-white/10 px-2 text-ac-caption font-semibold text-ac-white/80">
          Soon
        </span>
      ) : null}
      <span
        aria-hidden="true"
        className="ac-rail-tip pointer-events-none absolute left-[calc(100%+1.25rem)] z-50 translate-x-1 whitespace-nowrap rounded-full bg-ac-ink px-3.5 py-1.5 text-ac-small font-medium text-ac-white opacity-0 shadow-ac-lifted transition-[opacity,transform] duration-200 group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100"
      >
        {item.label}
      </span>
    </>
  );
  const cls = "ac-rail-item group relative flex h-12 w-full items-center gap-3 rounded-ac-row pl-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ac-white";
  if (!item.href) {
    return (
      <div aria-disabled="true" aria-label={`${item.label}, coming soon`} className={`${cls} opacity-60`}>
        {body}
      </div>
    );
  }
  return (
    <Link href={item.href} aria-label={item.label} aria-current={active ? "page" : undefined} className={cls}>
      {body}
    </Link>
  );
}

/**
 * The admin console frame (admin and superadmin): a floating navy sidebar that is a slim icon rail or open
 * with labels, a quiet top bar with the page title, and on phones a top row and a bottom tab bar.
 */
export function AdminShell({ role, name, roleLabel, onLogout, loggingOut, notice, children }: Props) {
  const pathname = usePathname();
  const groups = ADMIN_NAV[role];
  const home = role === "superadmin" ? "/superadmin" : "/admin";
  const all = groups.flatMap((g) => g.items);
  const current = all.find((item) => isActiveAdmin(item, pathname, home));
  const title = current?.label ?? "";
  // The superadmin dashboard draws its own chat icon and bell in its header row on wide screens.
  const onDashboard = role === "superadmin" && pathname === home;

  const [choice, setChoice] = useState<boolean | null>(readChoice);
  const wide = useWide();
  const collapsed = choice ?? !wide;
  function toggle() {
    const next = !collapsed;
    setChoice(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
    } catch {
      // Private window: the choice lasts until the page closes.
    }
  }
  const Toggle = collapsed ? PanelLeftOpen : PanelLeftClose;
  const tabs = all.filter((item) => item.href).slice(0, 5);

  return (
    <div data-area="admin" data-sb={collapsed ? "collapsed" : "expanded"} className={`ac-shell min-h-dvh bg-ac-canvas ${collapsed ? "" : "ac-open"}`}>
      {/* Desktop sidebar */}
      <aside className="ac-rail fixed bottom-3 left-3 top-3 z-30 hidden flex-col rounded-ac-rail bg-ac-side px-4 py-4 shadow-ac-lifted lg:flex">
        <div className="ac-rail-head">
          <Link href={home} aria-label="Apptitude home" className="flex min-h-11 shrink-0 items-center rounded-ac-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ac-white">
            <BrandTile />
            <span aria-hidden="true" className="ac-rail-label whitespace-nowrap text-[11px] font-semibold tracking-[0.12em] text-ac-white uppercase">
              Apptitude
            </span>
          </Link>
          <button
            type="button"
            onClick={toggle}
            aria-expanded={!collapsed}
            aria-controls="ac-nav"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="grid size-9 shrink-0 place-items-center rounded-ac-control bg-ac-white/10 text-ac-white transition-colors hover:bg-ac-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ac-white"
          >
            <Toggle className="size-[18px]" aria-hidden="true" />
          </button>
        </div>
        <nav id="ac-nav" aria-label="Main" className="mt-4 flex min-h-0 flex-1 flex-col gap-2 overflow-x-clip overflow-y-auto py-1">
          {groups.map((g, i) => (
            <div key={g.key} role="group" aria-label={g.title} className="flex flex-col gap-2">
              {i > 0 ? <hr className="ac-rail-group-rule mx-2 my-1 border-ac-white/15" /> : null}
              <p className="ac-rail-group-title truncate px-1 pt-3 pb-0.5 text-ac-caption font-semibold tracking-wide text-ac-white/80 uppercase">{g.title}</p>
              {g.items.map((item) => (
                <RailItem key={item.id} item={item} active={item === current} />
              ))}
            </div>
          ))}
        </nav>
        <div className="mt-3">
          <AccountMenu name={name} roleLabel={roleLabel} onLogout={onLogout} loggingOut={loggingOut} placement="rail" />
        </div>
      </aside>

      {/* Top bar */}
      <header className="bg-ac-canvas pt-[env(safe-area-inset-top)] lg:sticky lg:top-0 lg:z-20 lg:bg-ac-canvas/85 lg:backdrop-blur">
        <div className="flex items-center gap-2 px-4 pt-3 sm:px-6 lg:hidden">
          <Link href={home} aria-label="Apptitude home" className="flex min-h-11 shrink-0 items-center">
            <BrandTile size={36} />
          </Link>
          <p className="min-w-0 flex-1 truncate pl-1 text-ac-lead font-semibold">{title}</p>
          <ChatButton role={role} />
          <RoundBell />
          <AccountMenu name={name} roleLabel={roleLabel} onLogout={onLogout} loggingOut={loggingOut} placement="down" />
        </div>
        <div className="mx-auto hidden h-ac-topbar max-w-[1680px] items-center gap-6 px-10 lg:flex xl:px-14">
          <p className="min-w-0 flex-1 truncate text-ac-heading font-semibold">{title}</p>
          {onDashboard ? null : (
            <div className="flex items-center gap-1">
              <ChatButton role={role} />
              <RoundBell />
            </div>
          )}
        </div>
      </header>

      {notice ? <div className="mx-auto max-w-[1680px] px-4 pt-2 sm:px-6 lg:px-10 xl:px-14">{notice}</div> : null}
      <main id="main">
        <div className="mx-auto max-w-[1680px] px-4 pt-4 pb-32 sm:px-6 sm:pt-5 lg:px-10 lg:pt-2 lg:pb-10 xl:px-14">{children}</div>
      </main>

      {/* Phone and tablet: tabs along the bottom */}
      {tabs.length > 1 ? (
        <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 flex items-stretch justify-around border-t border-ac-line bg-ac-surface pb-[env(safe-area-inset-bottom,0px)] lg:hidden">
          {tabs.map((item) => {
            const active = item === current;
            return (
              <Link
                key={item.id}
                href={item.href!}
                aria-current={active ? "page" : undefined}
                className="relative flex min-h-[4.25rem] flex-1 flex-col items-center justify-center gap-1 px-0.5 pt-1.5 pb-1 text-[11px] leading-none"
              >
                <Icon3D icon={item.icon} tone={active ? "ember" : "paper"} />
                <span className={`max-w-full truncate ${active ? "font-semibold text-ac-ink" : "text-ac-muted"}`}>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      ) : null}
    </div>
  );
}
