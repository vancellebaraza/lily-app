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
  it("gives each role the destinations from the brief, and Home, profile, CV helper, Jobs and Applications are real for a seeker", () => {
    expect(NAV.seeker.map((i) => i.label)).toEqual(["Home", "My profile", "CV helper", "Jobs", "Applications", "Courses"]);
    expect(NAV.employer.map((i) => i.label)).toEqual(["Home", "Company profile", "Jobs", "Find talent"]);
    expect(NAV.admin.map((i) => i.label)).toEqual(["Home", "Approvals", "Payments", "Announcements", "Messages", "Content"]);
    expect(realItems("seeker").map((i) => i.href)).toEqual(["/seeker", "/seeker/profile", "/seeker/cv-helper", "/seeker/jobs", "/seeker/applications"]);
    expect(realItems("employer").map((i) => i.href)).toEqual(["/employer", "/employer/company", "/employer/jobs", "/employer/talent"]);
    expect(realItems("admin").map((i) => i.href)).toEqual(["/admin", "/admin/approvals", "/admin/payments", "/admin/announcements", "/admin/messages"]);
  });

  it("marks Home active only on the home page, the profile item on the profile page, and the waiting screen counts as the employer's Home", () => {
    const [home, profile] = NAV.seeker;
    expect(isActive(home, "/seeker")).toBe(true);
    expect(isActive(home, "/seeker/profile")).toBe(false);
    expect(isActive(profile, "/seeker/profile")).toBe(true);
    expect(isActive(NAV.employer[0], "/pending-approval")).toBe(true);
    expect(isActive(NAV.employer[1], "/employer/company")).toBe(true);
    expect(isActive(NAV.employer[0], "/employer/company")).toBe(false);
    expect(isActive(NAV.seeker[2], "/seeker")).toBe(false);
  });

  it("takes the page title from the active item", () => {
    expect(titleFor("seeker", "/seeker")).toBe("Home");
    expect(titleFor("seeker", "/seeker/profile")).toBe("My profile");
    expect(titleFor("seeker", "/seeker/jobs")).toBe("Jobs");
    expect(titleFor("seeker", "/seeker/jobs/abc")).toBe("Jobs");
    expect(titleFor("seeker", "/seeker/applications")).toBe("Applications");
    expect(titleFor("admin", "/admin")).toBe("Home");
    expect(titleFor("admin", "/admin/approvals")).toBe("Approvals");
    expect(titleFor("employer", "/pending-approval")).toBe("Home");
    expect(titleFor("employer", "/employer/company")).toBe("Company profile");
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

const base = { role: "seeker" as const, roleLabel: "Job seeker", name: "Wanjiru Kamau", collapsed: false, onToggle: () => {}, onLogout: () => {}, loggingOut: false };

describe("Sidebar", () => {
  it("makes real items links, shows the others under COMING SOON as disabled items with no per-item chip, and marks the page", () => {
    path.current = "/seeker/profile";
    render(<Sidebar {...base} />);
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/seeker");
    expect(screen.getByRole("link", { name: "My profile" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Jobs" })).toHaveAttribute("href", "/seeker/jobs");
    expect(screen.getByRole("link", { name: "Applications" })).toHaveAttribute("href", "/seeker/applications");
    expect(screen.queryByRole("link", { name: /Courses/ })).not.toBeInTheDocument();
    for (const label of ["Courses"]) {
      expect(screen.getByText(label).closest("[aria-disabled]")).toHaveAttribute("aria-disabled", "true");
    }
    expect(screen.getByText("Coming soon")).toBeInTheDocument();
    expect(screen.getByText("Job seeker", { selector: "p.uppercase" })).toBeInTheDocument();
    expect(screen.queryByText("Soon")).not.toBeInTheDocument();
  });

  it("puts one pill under the active item, 66px per place, and moves it when the page changes", () => {
    const pill = () => screen.getByRole("navigation", { name: "Main" }).querySelector(".sb-pill") as HTMLElement;
    path.current = "/seeker";
    const { rerender } = render(<Sidebar {...base} />);
    expect(pill().style.transform).toBe("translateY(0px)");
    path.current = "/seeker/profile";
    rerender(<Sidebar {...base} />);
    expect(pill().style.transform).toBe("translateY(66px)");
    expect(pill().style.opacity).toBe("1");
    path.current = "/somewhere-else";
    rerender(<Sidebar {...base} />);
    expect(pill().style.opacity).toBe("0");
  });

  it("has an icon-only Log out with a name and a tooltip, a truncated name with a tooltip, and logs out", async () => {
    const onLogout = vi.fn();
    const long = "Wanjiru ".repeat(20).trim();
    render(<Sidebar {...base} name={long} onLogout={onLogout} />);
    const name = screen.getByText(long);
    expect(name).toHaveClass("truncate");
    expect(name).toHaveAttribute("title", long);
    const button = screen.getByRole("button", { name: "Log out" });
    expect(button).toHaveTextContent("");
    await userEvent.click(button);
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  it("shows the initials of a one-letter, emoji or non-Latin name", () => {
    const { rerender } = render(<Sidebar {...base} role="admin" roleLabel="Admin" name="Q" />);
    expect(screen.getByText("Q", { selector: "span" })).toBeInTheDocument();
    rerender(<Sidebar {...base} role="admin" roleLabel="Admin" name="李 小龍" />);
    expect(screen.getByText("李小")).toBeInTheDocument();
  });

  it("copes with a very long role label", () => {
    render(<Sidebar {...base} roleLabel={"Regional hiring manager ".repeat(6)} />);
    expect(screen.getByText(/Regional hiring manager/, { selector: "p.uppercase" })).toHaveClass("truncate");
  });

  it("the collapse button says what it will do, reports aria-expanded, and calls onToggle", async () => {
    const onToggle = vi.fn();
    const { rerender } = render(<Sidebar {...base} onToggle={onToggle} />);
    const button = screen.getByRole("button", { name: "Collapse sidebar" });
    expect(button).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
    rerender(<Sidebar {...base} collapsed onToggle={onToggle} />);
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("complementary", { name: "Sidebar" })).toHaveAttribute("data-collapsed", "true");
    // Every item keeps its name in the rail, and has a tooltip.
    expect(screen.getByRole("link", { name: "Home" })).toBeInTheDocument();
    expect(screen.getByText("Courses · Soon")).toBeInTheDocument();
  });
});

describe("TabBar", () => {
  it("lists only the real places of a seeker, an employer and an admin", () => {
    const { container, rerender } = render(<TabBar role="seeker" />);
    expect(screen.getAllByRole("link").map((a) => a.textContent)).toEqual(["Home", "My profile", "CV helper", "Jobs", "Applications"]);
    rerender(<TabBar role="employer" />);
    expect(screen.getAllByRole("link").map((a) => a.textContent)).toEqual(["Home", "Company profile", "Jobs", "Find talent"]);
    rerender(<TabBar role="admin" />);
    expect(screen.getAllByRole("link").map((a) => a.textContent)).toEqual(["Home", "Approvals", "Payments", "Announcements", "Messages"]);
    expect(container).not.toBeEmptyDOMElement();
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
