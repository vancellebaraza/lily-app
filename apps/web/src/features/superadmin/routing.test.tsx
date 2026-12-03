import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NAV } from "@/components/shell/nav";
import type { User } from "@/lib/api/types";

const { replace, state } = vi.hoisted(() => ({ replace: vi.fn(), state: { user: null as unknown } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }), usePathname: () => "/superadmin" }));
vi.mock("@/features/auth/session", () => ({
  useSession: () => ({ user: state.user, loading: false, failed: false, retry: vi.fn(), logout: vi.fn() }),
}));

import { RoleGate } from "@/features/auth/guards";
import { homeFor } from "@/features/auth/routes";

const person = (role: User["role"], approval_status: User["approval_status"] = null): User => ({
  id: "1",
  email: "x@example.com",
  full_name: "X",
  phone: "254712345678",
  role,
  email_verified: true,
  approval_status,
});

beforeEach(() => replace.mockClear());

describe("superadmin routing", () => {
  it("a superadmin's home is /superadmin", () => {
    expect(homeFor(person("superadmin"))).toBe("/superadmin");
  });

  it("lets a superadmin into /superadmin", () => {
    state.user = person("superadmin");
    const view = render(<RoleGate role="superadmin">inside</RoleGate>);
    expect(view.getByText("inside")).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it.each([
    [person("admin"), "/admin"],
    [person("seeker"), "/seeker"],
    [person("employer", "approved"), "/employer"],
    [person("employer", "pending"), "/pending-approval"],
  ])("sends a %s who opens /superadmin to their own home", (user, home) => {
    state.user = user;
    const view = render(<RoleGate role="superadmin">inside</RoleGate>);
    expect(view.queryByText("inside")).toBeNull();
    expect(replace).toHaveBeenCalledWith(home);
  });

  it("sends a superadmin who opens /admin to /superadmin", () => {
    state.user = person("superadmin");
    render(<RoleGate role="admin">inside</RoleGate>);
    expect(replace).toHaveBeenCalledWith("/superadmin");
  });

  it("the superadmin sidebar has the seven items, each a link", () => {
    expect(NAV.superadmin.map((item) => [item.label, item.href])).toEqual([
      ["Overview", "/superadmin"],
      ["Admins", "/superadmin/admins"],
      ["Employers", "/superadmin/employers"],
      ["Announcements", "/superadmin/announcements"],
      ["Messages", "/superadmin/messages"],
      ["Payments", "/superadmin/payments"],
      ["Audit log", "/superadmin/audit-log"],
    ]);
  });
});
