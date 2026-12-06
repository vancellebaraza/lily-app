import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@/lib/api/types";

const { replace, state } = vi.hoisted(() => ({
  replace: vi.fn(),
  state: { user: null as unknown, path: "/employer" },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => state.path,
}));
vi.mock("./session", () => ({
  useSession: () => ({ user: state.user, loading: false, failed: false, retry: vi.fn(), logout: vi.fn() }),
}));
vi.mock("@/components/layout/AppLayout", () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/features/account/VerifyNotice", () => ({ VerifyNotice: () => null }));
vi.mock("@/components/ui/Toast", () => ({ useToast: () => ({ show: vi.fn() }) }));

import { PendingGate, RoleGate } from "./guards";
import { employerRedirect } from "./routes";

const base: User = {
  id: "1",
  email: "e@example.com",
  full_name: "E",
  phone: "254712345678",
  role: "employer",
  email_verified: true,
  approval_status: "approved",
};
const employer = (approval_status: User["approval_status"]): User => ({ ...base, approval_status });

beforeEach(() => {
  replace.mockClear();
});

describe("employerRedirect: who may open what", () => {
  it("approved employers may open everything under /employer", () => {
    for (const path of ["/employer", "/employer/company"]) {
      expect(employerRedirect(employer("approved"), path)).toBeNull();
    }
  });

  it("pending employers may open only the company profile, and are sent to the waiting screen otherwise", () => {
    expect(employerRedirect(employer("pending"), "/employer/company")).toBeNull();
    expect(employerRedirect(employer("pending"), "/employer")).toBe("/pending-approval");
    expect(employerRedirect(employer("pending"), "/employer/jobs")).toBe("/pending-approval");
    expect(employerRedirect(employer("pending"), "/employer/companyX")).toBe("/pending-approval");
  });

  it("Find talent (search and candidate pages) is for approved employers only", () => {
    for (const path of ["/employer/talent", "/employer/talent/abc"]) {
      expect(employerRedirect(employer("approved"), path)).toBeNull();
      expect(employerRedirect(employer("pending"), path)).toBe("/pending-approval");
      expect(employerRedirect(employer("rejected"), path)).toBe("/pending-approval");
    }
  });

  it("rejected employers stay on the waiting screen, even for the company profile", () => {
    expect(employerRedirect(employer("rejected"), "/employer/company")).toBe("/pending-approval");
    expect(employerRedirect(employer("rejected"), "/employer")).toBe("/pending-approval");
  });
});

describe("RoleGate (role matrix)", () => {
  function show(user: User | null, path: string, role: "employer" | "seeker" | "admin" = "employer") {
    state.user = user;
    state.path = path;
    return render(
      <RoleGate role={role}>
        <p>inside</p>
      </RoleGate>,
    );
  }

  it("lets an approved employer into /employer and /employer/company", () => {
    show(employer("approved"), "/employer");
    expect(screen.getByText("inside")).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("lets a pending employer into the company profile only", () => {
    const { unmount } = show(employer("pending"), "/employer/company");
    expect(screen.getByText("inside")).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
    unmount();
    show(employer("pending"), "/employer");
    expect(screen.queryByText("inside")).not.toBeInTheDocument();
    expect(replace).toHaveBeenCalledWith("/pending-approval");
  });

  it("keeps a rejected employer out of the company profile", () => {
    show(employer("rejected"), "/employer/company");
    expect(screen.queryByText("inside")).not.toBeInTheDocument();
    expect(replace).toHaveBeenCalledWith("/pending-approval");
  });

  it("sends other roles to their own home", () => {
    show({ ...base, role: "seeker", approval_status: null }, "/employer/company");
    expect(replace).toHaveBeenCalledWith("/seeker");
    replace.mockClear();
    show({ ...base, role: "admin", approval_status: null }, "/employer");
    expect(replace).toHaveBeenCalledWith("/admin");
  });

  it("keeps the seeker and admin areas to their own role", () => {
    show({ ...base, role: "seeker", approval_status: null }, "/seeker", "seeker");
    expect(screen.getByText("inside")).toBeInTheDocument();
    replace.mockClear();
    show(employer("approved"), "/seeker", "seeker");
    expect(replace).toHaveBeenCalledWith("/employer");
  });
});

describe("PendingGate", () => {
  it("shows the waiting screen to pending and rejected employers only", () => {
    state.path = "/pending-approval";
    for (const status of ["pending", "rejected"] as const) {
      state.user = employer(status);
      const { unmount } = render(
        <PendingGate>
          <p>waiting</p>
        </PendingGate>,
      );
      expect(screen.getByText("waiting")).toBeInTheDocument();
      unmount();
    }
    expect(replace).not.toHaveBeenCalled();
    state.user = employer("approved");
    render(
      <PendingGate>
        <p>waiting</p>
      </PendingGate>,
    );
    expect(replace).toHaveBeenCalledWith("/employer");
  });
});
