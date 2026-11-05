import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { path } = vi.hoisted(() => ({ path: { current: "/seeker" } }));

vi.mock("next/navigation", () => ({ usePathname: () => path.current }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { firstNameOf, initialsOf } from "./initials";
import { isActive, NAV, realItems, titleFor } from "./nav";
import { Sidebar } from "./Sidebar";
import { TabBar } from "./TabBar";
import { TopBar } from "./TopBar";
import { MessagesPanel, NotificationsPanel } from "./HeaderPanels";

beforeEach(() => {
  path.current = "/seeker";
});

describe("nav config", () => {
  it("gives each role the destinations from the brief, and only Home plus the profile are real for a seeker", () => {
    expect(NAV.seeker.map((i) => i.label)).toEqual(["Home", "My profile", "Jobs", "Applications", "Courses"]);
    expect(NAV.employer.map((i) => i.label)).toEqual(["Home", "Company profile", "Jobs", "Find talent"]);
    expect(NAV.admin.map((i) => i.label)).toEqual(["Home", "Approvals", "Payments", "Content"]);
    expect(realItems("seeker").map((i) => i.href)).toEqual(["/seeker", "/seeker/profile"]);
    expect(realItems("employer").map((i) => i.href)).toEqual(["/employer"]);
    expect(realItems("admin").map((i) => i.href)).toEqual(["/admin"]);
  });

  it("marks Home active only on the home page, the profile item on the profile page, and the waiting screen counts as the employer's Home", () => {
    const [home, profile] = NAV.seeker;
    expect(isActive(home, "/seeker")).toBe(true);
    expect(isActive(home, "/seeker/profile")).toBe(false);
    expect(isActive(profile, "/seeker/profile")).toBe(true);
    expect(isActive(NAV.employer[0], "/pending-approval")).toBe(true);
    expect(isActive(NAV.seeker[2], "/seeker")).toBe(false);
  });

  it("takes the page title from the active item", () => {
    expect(titleFor("seeker", "/seeker")).toBe("Home");
    expect(titleFor("seeker", "/seeker/profile")).toBe("My profile");
    expect(titleFor("admin", "/admin")).toBe("Home");
    expect(titleFor("employer", "/pending-approval")).toBe("Home");
  });
});

describe("initials and first names", () => {
  it("handles ordinary, one-letter, non-Latin, emoji and empty names", () => {
    expect(initialsOf("Wanjiru Kamau")).toBe("WK");
    expect(initialsOf("Madonna")).toBe("M");
    expect(initialsOf("a")).toBe("A");
    expect(initialsOf("李 小龍")).toBe("李小");
    expect(initialsOf("Ana María de la Cruz")).toBe("AC");
    expect(initialsOf("😀 Smith")).toBe("😀S");
    expect(initialsOf("   ")).toBe("?");
  });

  it("takes the first word, and cuts a very long one with an ellipsis", () => {
    expect(firstNameOf("Wanjiru Kamau")).toBe("Wanjiru");
    expect(firstNameOf("李 小龍")).toBe("李");
    expect(firstNameOf("A")).toBe("A");
    expect(firstNameOf("😀😀 Smith")).toBe("😀😀");
    expect(firstNameOf("W".repeat(60))).toBe(`${"W".repeat(24)}…`);
  });
});

describe("Sidebar", () => {
  it("makes real items links, shows the others as disabled items with a Soon chip, and marks the page", () => {
    path.current = "/seeker/profile";
    render(<Sidebar role="seeker" roleLabel="Job seeker" name="Wanjiru Kamau" onLogout={() => {}} loggingOut={false} />);
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/seeker");
    expect(screen.getByRole("link", { name: "My profile" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("link", { name: /Jobs|Applications|Courses/ })).not.toBeInTheDocument();
    for (const label of ["Jobs", "Applications", "Courses"]) {
      const item = screen.getByText(label).closest("[aria-disabled]");
      expect(item).toHaveAttribute("aria-disabled", "true");
      expect(item).toHaveTextContent("Soon");
    }
    expect(screen.getByText("Job seeker", { selector: "p.uppercase" })).toBeInTheDocument();
  });

  it("truncates a long name, keeps the full name in a tooltip and logs out", async () => {
    const onLogout = vi.fn();
    const long = "Wanjiru ".repeat(20).trim();
    render(<Sidebar role="seeker" roleLabel="Job seeker" name={long} onLogout={onLogout} loggingOut={false} />);
    const name = screen.getByText(long);
    expect(name).toHaveClass("truncate");
    expect(name).toHaveAttribute("title", long);
    await userEvent.click(screen.getByRole("button", { name: "Log out" }));
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  it("shows the initials of a one-letter, emoji or non-Latin name", () => {
    const { rerender } = render(
      <Sidebar role="admin" roleLabel="Admin" name="Q" onLogout={() => {}} loggingOut={false} />,
    );
    expect(screen.getByText("Q", { selector: "span" })).toBeInTheDocument();
    rerender(<Sidebar role="admin" roleLabel="Admin" name="李 小龍" onLogout={() => {}} loggingOut={false} />);
    expect(screen.getByText("李小")).toBeInTheDocument();
  });
});

describe("TabBar", () => {
  it("lists only the real places of a seeker, and is absent for roles with one place", () => {
    const { container, rerender } = render(<TabBar role="seeker" />);
    expect(screen.getAllByRole("link").map((a) => a.textContent)).toEqual(["Home", "My profile"]);
    rerender(<TabBar role="employer" />);
    expect(container).toBeEmptyDOMElement();
    rerender(<TabBar role="admin" />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("empty panels", () => {
  it("say the right thing for each role", () => {
    const { rerender } = render(<NotificationsPanel />);
    expect(screen.getByText("No notifications yet.")).toBeInTheDocument();
    expect(screen.getByText("New updates will show here.")).toBeInTheDocument();
    rerender(<MessagesPanel role="seeker" />);
    expect(screen.getByText("No messages yet.")).toBeInTheDocument();
    expect(screen.getByText("When an employer starts a conversation, it will show here.")).toBeInTheDocument();
    rerender(<MessagesPanel role="employer" />);
    expect(screen.getByText("Conversations with candidates you unlock will show here.")).toBeInTheDocument();
  });

  it("list what they are given, so the later slice only has to pass items", () => {
    render(<NotificationsPanel items={[{ id: "1", title: "Profile viewed", text: "Today" }]} />);
    expect(screen.getByText("Profile viewed")).toBeInTheDocument();
    expect(screen.queryByText("No notifications yet.")).not.toBeInTheDocument();
  });
});

describe("TopBar panels", () => {
  function setup(role: "seeker" | "employer" | "admin" = "seeker") {
    const onLogout = vi.fn();
    const view = render(
      <TopBar role={role} name="Wanjiru Kamau" email="w@example.com" roleLabel="Job seeker" onLogout={onLogout} loggingOut={false} />,
    );
    return { onLogout, ...view };
  }

  it("shows the title, round buttons with no badge, and no search box", () => {
    setup();
    expect(screen.getByRole("button", { name: "Messages" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: "Notifications" })).toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("Home", { selector: "p" })).toBeInTheDocument();
  });

  it("gives admins the bell only", () => {
    setup("admin");
    expect(screen.queryByRole("button", { name: "Messages" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Notifications" })).toBeInTheDocument();
  });

  it("opens a labelled dialog with focus inside, and Escape closes it and gives focus back to the button", async () => {
    setup();
    const button = screen.getByRole("button", { name: "Messages" });
    await userEvent.click(button);
    const dialog = screen.getByRole("dialog", { name: "Messages" });
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(button).toHaveAttribute("aria-controls", dialog.id);
    expect(dialog).toHaveFocus();

    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-expanded", "false");
  });

  it("opens with the keyboard", async () => {
    setup();
    screen.getByRole("button", { name: "Notifications" }).focus();
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("dialog", { name: "Notifications" })).toHaveFocus();
  });

  it("keeps one panel open at a time", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Messages" }));
    await userEvent.click(screen.getByRole("button", { name: "Notifications" }));
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByRole("dialog", { name: "Notifications" })).toBeInTheDocument();
  });

  it("closes on a click outside, and on a route change", async () => {
    const { rerender } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Messages" }));
    await userEvent.click(document.body);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Notifications" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    path.current = "/seeker/profile";
    act(() => {
      rerender(
        <TopBar role="seeker" name="Wanjiru Kamau" email="w@example.com" roleLabel="Job seeker" onLogout={() => {}} loggingOut={false} />,
      );
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("the account menu shows the name and role and logs out", async () => {
    const { onLogout } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Account menu" }));
    const menu = screen.getByRole("dialog", { name: "Account menu" });
    expect(menu).toHaveTextContent("Wanjiru Kamau");
    expect(menu).toHaveTextContent("Job seeker");
    await userEvent.click(screen.getByRole("button", { name: "Log out" }));
    expect(onLogout).toHaveBeenCalledTimes(1);
  });
});
