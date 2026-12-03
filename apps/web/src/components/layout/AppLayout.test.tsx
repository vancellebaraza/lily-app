import { render, screen } from "@testing-library/react";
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

import { AppLayout } from "./AppLayout";

const user = {
  id: "1",
  email: "w@example.com",
  full_name: "Wanjiru Kamau",
  phone: "254712345678",
  role: "seeker",
  email_verified: true,
  approval_status: null,
} as never;

const show = () =>
  render(
    <AppLayout user={user} onLogout={() => {}}>
      <p>page</p>
    </AppLayout>,
  );

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("sidebar collapse memory", () => {
  it("starts expanded, collapses, and keeps one boolean in storage", async () => {
    show();
    const aside = screen.getByRole("complementary", { name: "Sidebar" });
    expect(aside).toHaveAttribute("data-collapsed", "false");
    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(aside).toHaveAttribute("data-collapsed", "true");
    expect(window.localStorage.getItem("lily-sidebar-collapsed")).toBe("1");
    await userEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(window.localStorage.getItem("lily-sidebar-collapsed")).toBe("0");
  });

  it("opens collapsed from the very first render when the choice was saved", () => {
    window.localStorage.setItem("lily-sidebar-collapsed", "1");
    show();
    expect(screen.getByRole("complementary", { name: "Sidebar" })).toHaveAttribute("data-collapsed", "true");
  });

  it("works when storage is blocked", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    show();
    const aside = screen.getByRole("complementary", { name: "Sidebar" });
    expect(aside).toHaveAttribute("data-collapsed", "false");
    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(aside).toHaveAttribute("data-collapsed", "true");
  });
});

describe("profile photo in the shell", () => {
  it("shows the photo in the sidebar and in the phone top bar's account button", async () => {
    render(
      <AppLayout user={user} onLogout={() => {}} photoUrl="data:image/jpeg;base64,DDDD">
        <p>page</p>
      </AppLayout>,
    );
    const sidebar = screen.getByRole("complementary", { name: "Sidebar" });
    expect(sidebar.querySelector("[data-testid=avatar-photo]")).toHaveAttribute("src", "data:image/jpeg;base64,DDDD");
    const account = screen.getByRole("button", { name: "Account menu" });
    expect(account.querySelector("[data-testid=avatar-photo]")).toHaveAttribute("src", "data:image/jpeg;base64,DDDD");
    // Opening the menu shows it there too.
    await userEvent.click(account);
    expect(document.querySelectorAll("[data-testid=avatar-photo]").length).toBe(3);
  });

  it("keeps the initials without a photo", () => {
    show();
    expect(document.querySelector("[data-testid=avatar-photo]")).toBeNull();
    expect(screen.getAllByText("WK").length).toBeGreaterThan(0);
  });
});
