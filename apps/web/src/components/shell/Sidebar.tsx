"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Wordmark } from "@/components/layout/Wordmark";
import { LogOutIcon } from "@/components/ui/icons";
import { Avatar } from "./Avatar";
import { isActive, NAV, type NavItem } from "./nav";
import type { Role } from "@/lib/api/types";

const row = "flex min-h-12 items-center gap-3 rounded-2xl py-1.5 pr-3 pl-2 text-body font-medium";

/** The small glossy tile in front of a label: soft top light, an inner highlight, a tiny shadow. */
function NavTile({ active, dim = false, children }: { active: boolean; dim?: boolean; children: React.ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className={`flex size-9 shrink-0 items-center justify-center rounded-xl text-on-sidebar shadow-sidebar-tile transition-opacity duration-(--motion-duration) ease-calm ${
        active
          ? "bg-linear-to-br from-tile-blue-from to-tile-blue-to"
          : "bg-linear-to-b from-on-sidebar/20 to-on-sidebar/5"
      } ${dim ? "opacity-60" : ""}`}
    >
      {children}
    </span>
  );
}

function SidebarItem({ item, pathname }: { item: NavItem; pathname: string }) {
  const { Icon, label, href } = item;
  if (!href) {
    // Not a link: the page does not exist yet.
    return (
      <li>
        <div aria-disabled="true" className={`${row} text-sidebar-muted`}>
          <NavTile active={false} dim>
            <Icon />
          </NavTile>
          <span className="min-w-0 flex-1 truncate">{label}</span>
          <span className="rounded-pill bg-on-sidebar/10 px-2 py-0.5 text-[0.75rem] font-semibold text-on-sidebar-soft">
            Soon
          </span>
        </div>
      </li>
    );
  }
  const active = isActive(item, pathname);
  return (
    <li>
      <Link
        href={href}
        aria-current={active ? "page" : undefined}
        className={`press ${row} ${
          active
            ? "bg-sidebar-raised text-on-sidebar"
            : "text-on-sidebar-soft hover:bg-sidebar-raised/60 hover:text-on-sidebar"
        }`}
      >
        <NavTile active={active}>
          <Icon />
        </NavTile>
        <span className="min-w-0 flex-1 truncate">{label}</span>
      </Link>
    </li>
  );
}

/**
 * The floating dark sidebar (1024px and up): wordmark, the role, the role's nav, and the user card
 * with Log out. It lives in the layout, so it never re-animates when the page changes. The nav scrolls
 * inside it if the window is very short.
 */
export function Sidebar({
  role,
  roleLabel,
  name,
  onLogout,
  loggingOut,
}: {
  role: Role;
  roleLabel: string;
  name: string;
  onLogout: () => void;
  loggingOut: boolean;
}) {
  const pathname = usePathname();
  return (
    <aside aria-label="Sidebar" className="sticky top-0 hidden h-dvh w-[calc(var(--spacing-sidebar)+var(--shell-inset))] shrink-0 self-start py-(--shell-inset) pl-(--shell-inset) lg:block">
      <div className="flex h-full w-sidebar flex-col rounded-shell bg-sidebar p-4 text-on-sidebar">
        <div className="px-2">
          <Wordmark tone="light" />
        </div>
        <p className="mt-4 mb-2 px-3 text-[0.75rem] font-semibold tracking-[0.14em] text-sidebar-muted uppercase">
          {roleLabel}
        </p>
        <nav aria-label="Main" className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          <ul className="flex flex-col gap-1">
            {NAV[role].map((item) => (
              <SidebarItem key={item.id} item={item} pathname={pathname} />
            ))}
          </ul>
        </nav>

        <div className="mt-3 rounded-[1.25rem] bg-sidebar-raised p-3">
          <div className="flex items-center gap-3">
            <Avatar name={name} />
            <div className="min-w-0 flex-1">
              <p dir="auto" title={name} className="truncate font-semibold">
                {name}
              </p>
              <p className="truncate text-small text-sidebar-muted">{roleLabel}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onLogout}
            disabled={loggingOut}
            aria-busy={loggingOut || undefined}
            className="press mt-3 flex min-h-touch w-full items-center justify-center gap-2 rounded-pill bg-on-sidebar/10 text-small font-semibold text-on-sidebar hover:bg-on-sidebar/16 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <LogOutIcon className="size-4" />
            Log out
          </button>
        </div>
      </div>
    </aside>
  );
}
