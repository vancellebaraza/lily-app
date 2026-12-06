import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/seeker" }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { CountBadge, unreadCount, withUnread } from "./CountBadge";
import { TopBar } from "./TopBar";

afterEach(cleanup);

describe("unreadCount", () => {
  it("keeps whole non-negative numbers and cleans up everything else", () => {
    expect([0, 1, 9, 10, 100, 1000].map(unreadCount)).toEqual([0, 1, 9, 10, 100, 1000]);
    expect(unreadCount(-3)).toBe(0);
    expect(unreadCount(2.7)).toBe(2);
    expect(unreadCount(0.4)).toBe(0);
    expect(unreadCount(Number.NaN)).toBe(0);
    expect(unreadCount(Number.POSITIVE_INFINITY)).toBe(0);
    expect(unreadCount(undefined)).toBe(0);
    expect(unreadCount(null)).toBe(0);
    expect(unreadCount("5" as unknown as number)).toBe(0);
  });
});

describe("withUnread", () => {
  it("adds the real count to the name, and nothing at zero", () => {
    expect(withUnread("Notifications", 3)).toBe("Notifications, 3 unread");
    expect(withUnread("Notifications", 120)).toBe("Notifications, 120 unread");
    expect(withUnread("Notifications", 0)).toBe("Notifications");
    expect(withUnread("Notifications", -1)).toBe("Notifications");
    expect(withUnread("Messages", undefined)).toBe("Messages");
  });
});

describe("CountBadge", () => {
  const text = (count: number) => {
    const { container, unmount } = render(<CountBadge count={count} />);
    const value = container.textContent;
    unmount();
    return value;
  };

  it("is hidden at 0 and for bad input, shows 1 to 9, then 9+", () => {
    expect(text(0)).toBe("");
    expect(text(-5)).toBe("");
    expect(text(Number.NaN)).toBe("");
    expect(text(1)).toBe("1");
    expect(text(9)).toBe("9");
    expect(text(10)).toBe("9+");
    expect(text(100)).toBe("9+");
    expect(text(1000)).toBe("9+");
    expect(text(2.7)).toBe("2");
  });

  it("is decorative", () => {
    const { container } = render(<CountBadge count={4} />);
    const badge = container.firstElementChild as HTMLElement;
    expect(badge).toHaveAttribute("aria-hidden", "true");
    expect(badge).toHaveClass("count-badge");
  });

  it("does not pop on first render, pops when the count goes up, and not when it goes down", () => {
    const { container, rerender } = render(<CountBadge count={2} />);
    expect(container.firstElementChild).not.toHaveAttribute("data-pop");
    rerender(<CountBadge count={3} />);
    expect(container.firstElementChild).toHaveAttribute("data-pop", "true");
    const popped = container.firstElementChild;
    rerender(<CountBadge count={1} />);
    expect(container.firstElementChild).toBe(popped);
  });

  it("pops when it appears from zero", () => {
    const { container, rerender } = render(<CountBadge count={0} />);
    expect(container.firstElementChild).toBeNull();
    rerender(<CountBadge count={1} />);
    expect(container.firstElementChild).toHaveAttribute("data-pop", "true");
  });
});

describe("top bar buttons", () => {
  const bar = (role: "seeker" | "employer" | "admin", unread?: { messages?: number; notifications?: number }) =>
    render(
      <TopBar role={role} name="Wanjiru Kamau" email="w@example.com" roleLabel="Job seeker" onLogout={() => {}} loggingOut={false} unread={unread} />,
    );

  it("shows no badge and a plain name when there is no data", () => {
    const { container } = bar("seeker");
    expect(container.querySelector(".count-badge")).toBeNull();
    expect(screen.getByRole("button", { name: "Notifications" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Messages" })).toBeInTheDocument();
  });

  it("puts the count in the accessible name, keeps the badge out of it, and hides at zero", () => {
    const { container } = bar("seeker", { notifications: 3, messages: 0 });
    const button = screen.getByRole("button", { name: "Notifications, 3 unread" });
    expect(within(button).getByText("3")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByRole("button", { name: "Messages" })).toBeInTheDocument();
    expect(container.querySelectorAll(".count-badge")).toHaveLength(1);
  });

  it("shows 9+ visually but names the real count", () => {
    bar("employer", { messages: 1000 });
    const button = screen.getByRole("button", { name: "Messages, 1000 unread" });
    expect(button).toHaveTextContent("9+");
  });

  it("gives admins the bell only", () => {
    bar("admin", { messages: 4, notifications: 2 });
    expect(screen.queryByRole("button", { name: /^Messages/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Notifications, 2 unread" })).toBeInTheDocument();
  });

  it("keeps aria-expanded in step with the panel, with mouse and keyboard", async () => {
    bar("seeker");
    const bell = screen.getByRole("button", { name: "Notifications" });
    expect(bell).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(bell);
    expect(bell).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{Escape}");
    expect(bell).toHaveAttribute("aria-expanded", "false");
    expect(bell).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(bell).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(bell);
    expect(bell).toHaveAttribute("aria-expanded", "false");
  });

  it("uses the dome button class on the two buttons and draws decorative icons", () => {
    const { container } = bar("seeker");
    for (const name of ["Messages", "Notifications"]) {
      const button = screen.getByRole("button", { name });
      expect(button).toHaveClass("hb");
      expect(button.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    }
    expect(container.querySelectorAll(".hi-dot")).toHaveLength(3);
    expect(container.querySelectorAll(".hi-bell")).toHaveLength(1);
  });

  it("panels have a decorative illustration, a header icon tile, and no controls", async () => {
    bar("seeker");
    await userEvent.click(screen.getByRole("button", { name: "Messages" }));
    const dialog = screen.getByRole("dialog", { name: "Messages" });
    expect(dialog.querySelectorAll("svg[aria-hidden=true]").length).toBeGreaterThanOrEqual(2);
    expect(within(dialog).queryByRole("button")).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("link")).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/mark all/i)).not.toBeInTheDocument();
  });
});
