"use client";

import { usePathname } from "next/navigation";
import { useState } from "react";
import { roleLabels } from "@/features/auth/routes";
import type { User } from "@/lib/api/types";
import { AdminShell } from "@/components/admin-shell/AdminShell";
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
  /** The person's profile photo for the sidebar and top bar avatars. Null or missing: initials. */
  photoUrl?: string | null;
  /** The number on the bell (job seekers: unread announcements). */
  unreadNotifications?: number;
  /** What the bell opens, when it is more than the empty notifications panel. */
  notificationsPanel?: React.ReactNode;
  children: React.ReactNode;
};

const STORAGE_KEY = "lily-sidebar-collapsed";

/**
 * The one thing kept in browser storage: whether the sidebar is collapsed (a single boolean, no
 * personal data). It is read when the frame first mounts, which only happens in the browser after the
 * session check, so the very first paint already has the right width. Everything works without it.
 */
function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function saveCollapsed(value: boolean) {
  try {
    window.localStorage.setItem(STORAGE_KEY, value ? "1" : "0");
  } catch {
    // Private window or blocked storage: the choice just lasts until the page is closed.
  }
}

/**
 * Frame for signed-in pages. From 1024px: a floating dark sidebar and, beside it, the cream page
 * area with the top bar. Under 1024px: a compact top bar and, for roles with more than one page, a
 * bottom tab bar. The frame lives in the layout, so it does not animate when the page changes.
 */
export function AppLayout(props: AppLayoutProps) {
  const { user } = props;
  const pathname = usePathname() ?? "";
  // A printable report has no frame at all: just the A4 sheet.
  if ((user.role === "admin" || user.role === "superadmin") && pathname.endsWith("/report")) {
    return (
      <div data-area="admin" className="ac-report-desk min-h-dvh bg-ac-sunken">
        {props.children}
      </div>
    );
  }
  // Admins and superadmins get the admin console frame; job seekers and employers keep theirs.
  if (user.role === "admin" || user.role === "superadmin") {
    return (
      <AdminShell role={user.role} name={user.full_name} roleLabel={roleLabels[user.role]} onLogout={props.onLogout} loggingOut={props.loggingOut ?? false} notice={props.notice}>
        {props.children}
      </AdminShell>
    );
  }
  return <MemberLayout {...props} />;
}

function MemberLayout({ user, onLogout, loggingOut = false, notice, photoUrl, unreadNotifications, notificationsPanel, children }: AppLayoutProps) {
  const roleLabel = roleLabels[user.role];
  const [collapsed, setCollapsed] = useState(readCollapsed);
  function toggle() {
    saveCollapsed(!collapsed);
    setCollapsed(!collapsed);
  }
  return (
    <div className="min-h-dvh bg-cream lg:flex">
      <Sidebar role={user.role} roleLabel={roleLabel} name={user.full_name}
        photoUrl={photoUrl}
        collapsed={collapsed}
        onToggle={toggle}
        onLogout={onLogout}
        loggingOut={loggingOut}
      />
      <div className="flex min-h-dvh min-w-0 flex-1 flex-col">
        <TopBar
          role={user.role}
          name={user.full_name}
          email={user.email}
          photoUrl={photoUrl}
          unread={{ notifications: unreadNotifications }}
          notificationsPanel={notificationsPanel}
          roleLabel={roleLabel}
          onLogout={onLogout}
          loggingOut={loggingOut}
        />
        {notice ? <div className="mx-auto w-full max-w-shell px-4 pt-2 md:px-6 lg:px-10">{notice}</div> : null}
        <main
          id="main"
          className="mx-auto w-full max-w-shell flex-1 px-4 pt-4 pb-[calc(var(--shell-tabbar)+1rem)] md:px-6 lg:px-10 lg:pt-4 lg:pb-10"
        >
          {children}
        </main>
      </div>
      <TabBar role={user.role} />
    </div>
  );
}
