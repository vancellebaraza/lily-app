import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = { path: "/superadmin" };
vi.mock("next/navigation", () => ({ usePathname: () => nav.path, useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { AppLayout } from "@/components/layout/AppLayout";

const person = (role: string) =>
  ({ id: "1", email: "x@lily.test", full_name: "Amina Otieno", phone: "254712345678", role, email_verified: true, approval_status: null }) as never;

const show = (role: string) =>
  render(
    <AppLayout user={person(role)} onLogout={() => {}}>
      <p>page</p>
    </AppLayout>,
  );

beforeEach(() => {
  // A wide screen: the sidebar starts open when nothing is saved.
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: true, media: q, addEventListener: () => {}, removeEventListener: () => {} }));
});
afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

describe("admin console shell", () => {
  it("superadmins get the admin console with their grouped menu, the current page marked", () => {
    nav.path = "/superadmin";
    const { container } = show("superadmin");
    expect(container.querySelector(".ac-shell")).toHaveAttribute("data-area", "admin");
    const menu = screen.getAllByRole("navigation", { name: "Main" })[0];
    expect(within(menu).getByRole("group", { name: "Platform" })).toBeInTheDocument();
    expect(within(menu).getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
    expect(within(menu).getByRole("link", { name: "Audit log" })).toHaveAttribute("href", "/superadmin/audit-log");
  });

  it("admins get it too, with Content shown as coming soon and not a link", () => {
    nav.path = "/admin/approvals";
    const { container } = show("admin");
    expect(container.querySelector(".ac-shell")).not.toBeNull();
    const menu = screen.getAllByRole("navigation", { name: "Main" })[0];
    expect(within(menu).getByRole("link", { name: "Approvals" })).toHaveAttribute("aria-current", "page");
    expect(within(menu).queryByRole("link", { name: /Content/ })).toBeNull();
  });

  it.each(["seeker", "employer"])("a %s keeps the old shell", (role) => {
    nav.path = `/${role}`;
    const { container } = show(role);
    expect(container.querySelector(".ac-shell")).toBeNull();
    expect(screen.getByRole("complementary", { name: "Sidebar" })).toBeInTheDocument();
  });

  it("the collapse button closes the sidebar and remembers it", async () => {
    nav.path = "/superadmin";
    const { container } = show("superadmin");
    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(container.querySelector(".ac-shell")).toHaveAttribute("data-sb", "collapsed");
    expect(window.localStorage.getItem("lily-sidebar-collapsed")).toBe("1");
  });

  it("the account menu offers Log out", async () => {
    nav.path = "/admin";
    const onLogout = vi.fn();
    render(
      <AppLayout user={person("admin")} onLogout={onLogout}>
        <p>page</p>
      </AppLayout>,
    );
    await userEvent.click(screen.getAllByRole("button", { name: /Account menu/ })[0]);
    await userEvent.click(screen.getByRole("menuitem", { name: "Log out" }));
    expect(onLogout).toHaveBeenCalled();
  });
});
