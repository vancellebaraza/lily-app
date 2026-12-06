import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { replace, pathname, search } = vi.hoisted(() => ({
  replace: vi.fn(),
  pathname: { current: "/login" },
  search: { current: "" },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => pathname.current,
  useSearchParams: () => new URLSearchParams(search.current),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/api", async () => {
  const client = await import("@/lib/api/client");
  return { ApiError: client.ApiError, api: { login: vi.fn(), signup: vi.fn() } };
});
vi.mock("./session", () => ({ useSession: () => ({ setUser: vi.fn() }) }));

import { AuthCard } from "./AuthCard";

function reducedMotion(on: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: on && query.includes("prefers-reduced-motion"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}

beforeEach(() => {
  pathname.current = "/login";
  search.current = "";
  window.history.replaceState(null, "", "/login");
  reducedMotion(false);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AuthCard tabs", () => {
  it("has the tab semantics: a tablist, two tabs, one selected, one panel", () => {
    render(<AuthCard />);
    expect(screen.getByRole("tablist", { name: "Account" })).toBeInTheDocument();
    const login = screen.getByRole("tab", { name: "Login" });
    const signup = screen.getByRole("tab", { name: "Sign Up" });
    expect(login).toHaveAttribute("aria-selected", "true");
    expect(signup).toHaveAttribute("aria-selected", "false");
    expect(login).toHaveAttribute("tabindex", "0");
    expect(signup).toHaveAttribute("tabindex", "-1");
    expect(screen.getByRole("tabpanel")).toHaveAccessibleName("Login");
    expect(screen.getByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
  });

  it("the form heading is the page's one h1, and the first run rises piece by piece until the first switch", async () => {
    render(<AuthCard />);
    expect(screen.getByRole("heading", { level: 1, name: "Welcome back" })).toBeInTheDocument();
    expect(screen.getByRole("tabpanel")).toHaveClass("auth-intro");
    await userEvent.click(screen.getByRole("tab", { name: "Sign Up" }));
    expect(screen.getByRole("tabpanel")).not.toHaveClass("auth-intro");
  });

  it("opens on Sign Up when the address is /signup", () => {
    pathname.current = "/signup";
    render(<AuthCard />);
    expect(screen.getByRole("tab", { name: "Sign Up" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("heading", { name: "Create your account" })).toBeInTheDocument();
  });

  it("switches on click, updates the address and the title, and does not reload", async () => {
    const pushState = vi.spyOn(window.history, "pushState");
    render(<AuthCard />);
    await userEvent.click(screen.getByRole("tab", { name: "Sign Up" }));

    expect(screen.getByRole("tab", { name: "Sign Up" })).toHaveAttribute("aria-selected", "true");
    expect(pushState).toHaveBeenCalledWith(null, "", "/signup");
    expect(window.location.pathname).toBe("/signup");
    expect(document.title).toBe("Create account · Apptitude");
    expect(await screen.findByRole("heading", { name: "Create your account" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Welcome back" })).not.toBeInTheDocument();
  });

  it("moves between tabs with the arrow keys, Home and End, and keeps focus on the tab", async () => {
    render(<AuthCard />);
    screen.getByRole("tab", { name: "Login" }).focus();

    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Sign Up" })).toHaveFocus();
    expect(screen.getByRole("tab", { name: "Sign Up" })).toHaveAttribute("aria-selected", "true");
    expect(window.location.pathname).toBe("/signup");

    await userEvent.keyboard("{ArrowRight}"); // wraps round
    expect(screen.getByRole("tab", { name: "Login" })).toHaveFocus();
    expect(window.location.pathname).toBe("/login");

    await userEvent.keyboard("{End}");
    expect(screen.getByRole("tab", { name: "Sign Up" })).toHaveFocus();
    await userEvent.keyboard("{Home}");
    expect(screen.getByRole("tab", { name: "Login" })).toHaveFocus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(screen.getByRole("tab", { name: "Sign Up" })).toHaveFocus();
  });

  it("the footer link switches too and puts the cursor in the first field", async () => {
    render(<AuthCard />);
    await userEvent.click(screen.getByRole("link", { name: "Sign up" }));
    await waitFor(() => expect(screen.getByLabelText("Full name")).toHaveFocus());
    expect(screen.getByRole("tab", { name: "Sign Up" })).toHaveAttribute("aria-selected", "true");

    await userEvent.click(screen.getByRole("link", { name: "Log in" }));
    await waitFor(() => expect(screen.getByLabelText("Email")).toHaveFocus());
    expect(window.location.pathname).toBe("/login");
  });

  it("follows the back button", async () => {
    render(<AuthCard />);
    await userEvent.click(screen.getByRole("tab", { name: "Sign Up" }));
    await screen.findByRole("heading", { name: "Create your account" });

    act(() => {
      window.history.replaceState(null, "", "/login");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.getByRole("tab", { name: "Login" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
  });

  it("survives a quick second click: the last choice wins and only one form is shown", async () => {
    render(<AuthCard />);
    const login = screen.getByRole("tab", { name: "Login" });
    const signup = screen.getByRole("tab", { name: "Sign Up" });
    await userEvent.click(signup);
    await userEvent.click(login);
    await userEvent.click(signup);

    expect(signup).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("heading", { name: "Create your account" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Welcome back" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
    await waitFor(() => expect(screen.getByRole("tabpanel")).toHaveAttribute("data-phase", "in"));
  });

  it("ends on the form that was clicked last even when the clicks cross", async () => {
    render(<AuthCard />);
    await userEvent.click(screen.getByRole("tab", { name: "Sign Up" }));
    await userEvent.click(screen.getByRole("tab", { name: "Login" }));
    expect(await screen.findByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("tabpanel")).toHaveAttribute("data-phase", "in"));
  });

  it("with reduced motion the new form is there at once, with no fade phase", async () => {
    reducedMotion(true);
    render(<AuthCard />);
    await userEvent.click(screen.getByRole("tab", { name: "Sign Up" }));
    // No waiting: the swap is synchronous.
    expect(screen.getByRole("heading", { name: "Create your account" })).toBeInTheDocument();
    expect(screen.getByRole("tabpanel")).toHaveAttribute("data-phase", "in");
  });

  it("reads ?role=employer when the Sign Up tab opens from a link", () => {
    pathname.current = "/signup";
    search.current = "role=employer";
    render(<AuthCard />);
    expect(screen.getByRole("radio", { name: "Employer" })).toBeChecked();
  });

  it("has no Google button and no Remember me on either tab", async () => {
    render(<AuthCard />);
    expect(screen.queryByText(/google|remember me/i)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "Sign Up" }));
    await screen.findByRole("heading", { name: "Create your account" });
    expect(screen.queryByText(/google|remember me/i)).not.toBeInTheDocument();
  });
});
