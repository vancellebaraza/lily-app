"use client";

import { roleLabels } from "@/features/auth/routes";
import type { User } from "@/lib/api/types";
import { Sidebar } from "@/components/shell/Sidebar";
import { TabBar } from "@/components/shell/TabBar";
import { TopBar } from "@/components/shell/TopBar";
import "@/components/shell/app-shell.css";

type AppLayoutProps = {
  user: User;
  onLogout: () => void;
  loggingOut?: boolean;
  /** Optional strip shown at the top of the page area, such as a reminder. */
  notice?: React.ReactNode;
  children: React.ReactNode;
};

/**
 * Frame for signed-in pages. From 1024px: a floating dark sidebar and, beside it, the cream page
 * area with the top bar. Under 1024px: a compact top bar and, for roles with more than one page, a
 * bottom tab bar. The frame lives in the layout, so it does not animate when the page changes.
 */
export function AppLayout({ user, onLogout, loggingOut = false, notice, children }: AppLayoutProps) {
  const roleLabel = roleLabels[user.role];
  return (
    <div className="min-h-dvh bg-cream lg:flex">
      <Sidebar role={user.role} roleLabel={roleLabel} name={user.full_name} onLogout={onLogout} loggingOut={loggingOut} />
      <div className="flex min-h-dvh min-w-0 flex-1 flex-col">
        <TopBar
          role={user.role}
          name={user.full_name}
          email={user.email}
          roleLabel={roleLabel}
          onLogout={onLogout}
          loggingOut={loggingOut}
        />
        {notice ? <div className="mx-auto w-full max-w-shell px-4 pt-2 lg:px-6">{notice}</div> : null}
        <main
          id="main"
          className="mx-auto w-full max-w-shell flex-1 px-4 pt-4 pb-[calc(var(--shell-tabbar)+1rem)] lg:px-6 lg:pt-4 lg:pb-10"
        >
          {children}
        </main>
      </div>
      <TabBar role={user.role} />
    </div>
  );
}
