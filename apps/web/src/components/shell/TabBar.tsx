"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Role } from "@/lib/api/types";
import { isActive, realItems } from "./nav";

/**
 * The phone and tablet tab bar: only the places that exist for this role. It is hidden when there is
 * only one place (employer and admin today), because a bar with a single tab says nothing. 56px tall
 * plus the home-bar inset; every target is 44px or more.
 */
export function TabBar({ role }: { role: Role }) {
  const pathname = usePathname();
  const items = realItems(role);
  if (items.length < 2) return null;
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-hairline bg-surface pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] lg:hidden"
    >
      <ul className="flex h-14">
        {items.map((item) => {
          const active = isActive(item, pathname);
          const { Icon } = item;
          return (
            <li key={item.id} className="flex-1">
              <Link
                href={item.href!}
                aria-current={active ? "page" : undefined}
                className={`press flex h-full min-h-touch min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 ${items.length > 4 ? "text-[0.75rem]" : "text-[0.8125rem]"} font-medium ${
                  active ? "text-accent" : "text-ink-soft"
                }`}
              >
                <Icon />
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
