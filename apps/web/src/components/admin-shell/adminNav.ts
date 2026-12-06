import { Building2, CreditCard, House, Layers, LayoutGrid, Megaphone, MessagesSquare, ScrollText, ShieldCheck, UserCog, type LucideIcon } from "lucide-react";

export type AdminRole = "admin" | "superadmin";
export type AdminNavItem = { id: string; label: string; icon: LucideIcon; href?: string };
export type AdminNavGroup = { key: string; title: string; items: AdminNavItem[] };

/** The admin console menu, in groups like the reference sidebar. Items without an href are "Soon". */
export const ADMIN_NAV: Record<AdminRole, AdminNavGroup[]> = {
  superadmin: [
    {
      key: "platform",
      title: "Platform",
      items: [
        { id: "home", label: "Overview", icon: LayoutGrid, href: "/superadmin" },
        { id: "admins", label: "Admins", icon: UserCog, href: "/superadmin/admins" },
        { id: "employers", label: "Employers", icon: Building2, href: "/superadmin/employers" },
        { id: "announcements", label: "Announcements", icon: Megaphone, href: "/superadmin/announcements" },
        { id: "messages", label: "Messages", icon: MessagesSquare, href: "/superadmin/messages" },
      ],
    },
    {
      key: "records",
      title: "Records",
      items: [
        { id: "payments", label: "Payments", icon: CreditCard, href: "/superadmin/payments" },
        { id: "audit", label: "Audit log", icon: ScrollText, href: "/superadmin/audit-log" },
      ],
    },
  ],
  admin: [
    {
      key: "work",
      title: "Admin",
      items: [
        { id: "home", label: "Home", icon: House, href: "/admin" },
        { id: "approvals", label: "Approvals", icon: ShieldCheck, href: "/admin/approvals" },
        { id: "payments", label: "Payments", icon: CreditCard, href: "/admin/payments" },
        { id: "announcements", label: "Announcements", icon: Megaphone, href: "/admin/announcements" },
        { id: "messages", label: "Messages", icon: MessagesSquare, href: "/admin/messages" },
      ],
    },
    { key: "soon", title: "Coming soon", items: [{ id: "content", label: "Content", icon: Layers }] },
  ],
};

/** The home page of each role is an exact match; every other item also covers the pages under it. */
export function isActiveAdmin(item: AdminNavItem, pathname: string, home: string): boolean {
  if (!item.href) return false;
  if (item.href === home) return pathname === home;
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}
