import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const { session, refresh } = vi.hoisted(() => ({ session: { user: null as unknown }, refresh: vi.fn() }));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("./session", () => ({ useSession: () => ({ user: session.user, refresh }) }));

import { PendingApproval } from "./PendingApproval";

const employer = (approval_status: string) => ({ id: "2", role: "employer", approval_status });

describe("PendingApproval", () => {
  it("pending: the existing title and text, plus a pill to the company profile", () => {
    session.user = employer("pending");
    render(<PendingApproval />);
    expect(screen.getByRole("heading", { level: 1, name: "We’re checking your account" })).toBeInTheDocument();
    expect(
      screen.getByText("A Apptitude admin looks at every new employer. You’ll be able to post jobs as soon as you’re approved."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Complete your company profile" })).toHaveAttribute("href", "/employer/company");
  });

  it("rejected: the existing message and no action", () => {
    session.user = employer("rejected");
    render(<PendingApproval />);
    expect(screen.getByRole("heading", { level: 1, name: "Your account was not approved" })).toBeInTheDocument();
    expect(
      screen.getByText("We couldn’t approve this employer account. Please contact Apptitude support if you think this is a mistake."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("asks the server again when the person comes back to the tab, so an admin's decision shows without a reload", () => {
    session.user = employer("pending");
    refresh.mockClear();
    render(<PendingApproval />);
    expect(refresh).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("focus"));
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
