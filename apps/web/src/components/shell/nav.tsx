import type { SVGProps } from "react";
import {
  BellIcon,
  BriefcaseIcon,
  BuildingIcon,
  CapIcon,
  CardIcon,
  ChatIcon,
  ClipboardIcon,
  FileIcon,
  HomeIcon,
  LayersIcon,
  SearchIcon,
  ShieldIcon,
  UserIcon,
} from "@/components/ui/icons";
import type { Role } from "@/lib/api/types";

export type NavItem = {
  id: string;
  label: string;
  Icon: (props: SVGProps<SVGSVGElement>) => React.JSX.Element;
  /** Real items have a page. Items without one are shown as "Soon" and are not links. */
  href?: string;
  /** Other addresses that count as this item (the employer's waiting screen counts as Home). */
  alsoActiveOn?: readonly string[];
};

/** One list per role. The sidebar, the phone tab bar and the page title all read it. */
export const NAV: Record<Role, readonly NavItem[]> = {
  seeker: [
    { id: "home", label: "Home", Icon: HomeIcon, href: "/seeker" },
    { id: "profile", label: "My profile", Icon: UserIcon, href: "/seeker/profile" },
    { id: "cv", label: "CV helper", Icon: FileIcon, href: "/seeker/cv-helper" },
    { id: "jobs", label: "Jobs", Icon: BriefcaseIcon, href: "/seeker/jobs" },
    { id: "applications", label: "Applications", Icon: ClipboardIcon, href: "/seeker/applications" },
    { id: "courses", label: "Courses", Icon: CapIcon },
  ],
  employer: [
    { id: "home", label: "Home", Icon: HomeIcon, href: "/employer", alsoActiveOn: ["/pending-approval"] },
    { id: "company", label: "Company profile", Icon: BuildingIcon, href: "/employer/company" },
    { id: "jobs", label: "Jobs", Icon: BriefcaseIcon, href: "/employer/jobs" },
    { id: "talent", label: "Find talent", Icon: SearchIcon, href: "/employer/talent" },
  ],
  admin: [
    { id: "home", label: "Home", Icon: HomeIcon, href: "/admin" },
    { id: "approvals", label: "Approvals", Icon: ShieldIcon, href: "/admin/approvals" },
    { id: "payments", label: "Payments", Icon: CardIcon, href: "/admin/payments" },
    { id: "announcements", label: "Announcements", Icon: BellIcon, href: "/admin/announcements" },
    { id: "messages", label: "Messages", Icon: ChatIcon, href: "/admin/messages" },
    { id: "content", label: "Content", Icon: LayersIcon },
  ],
  superadmin: [
    { id: "home", label: "Overview", Icon: HomeIcon, href: "/superadmin" },
    { id: "admins", label: "Admins", Icon: ShieldIcon, href: "/superadmin/admins" },
    { id: "employers", label: "Employers", Icon: BuildingIcon, href: "/superadmin/employers" },
    { id: "announcements", label: "Announcements", Icon: BellIcon, href: "/superadmin/announcements" },
    { id: "messages", label: "Messages", Icon: ChatIcon, href: "/superadmin/messages" },
    { id: "payments", label: "Payments", Icon: CardIcon, href: "/superadmin/payments" },
    { id: "audit", label: "Audit log", Icon: ClipboardIcon, href: "/superadmin/audit-log" },
  ],
};

/** The destinations that exist today. */
export function realItems(role: Role): NavItem[] {
  return NAV[role].filter((item) => item.href);
}

export function isActive(item: NavItem, pathname: string): boolean {
  if (!item.href) return false;
  if (pathname === item.href || item.alsoActiveOn?.includes(pathname)) return true;
  // Home is only itself; a deeper page such as /seeker/profile belongs to its own item.
  return item.id !== "home" && pathname.startsWith(`${item.href}/`);
}

/** The title in the top bar: the label of the item the page belongs to. */
/** Pages that are not in the menu but still need their own title. */
const OTHER_TITLES: Record<string, string> = { "/seeker/announcements": "Announcements" };

export function titleFor(role: Role, pathname: string): string {
  return NAV[role].find((item) => isActive(item, pathname))?.label ?? OTHER_TITLES[pathname] ?? "Home";
}
