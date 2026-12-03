import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { session } = vi.hoisted(() => ({ session: { user: null as null | Record<string, unknown> } }));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("next/image", () => ({
  // eslint-disable-next-line @next/next/no-img-element
  default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}));
vi.mock("@/features/auth/session", () => ({ useSession: () => ({ user: session.user }) }));

import Landing from "@/app/(public)/page";
import { LandingHeader } from "./LandingHeader";

beforeEach(() => {
  session.user = null;
});

describe("LandingHeader", () => {
  it("offers Log in and Get started to a visitor", () => {
    render(<LandingHeader />);
    expect(screen.getByRole("link", { name: "Log in" })).toHaveAttribute("href", "/login");
    expect(screen.getByRole("link", { name: "Get started" })).toHaveAttribute("href", "/signup");
    expect(screen.queryByRole("link", { name: "Open app" })).not.toBeInTheDocument();
  });

  it.each([
    ["seeker", null, "/seeker"],
    ["admin", null, "/admin"],
    ["employer", "approved", "/employer"],
    ["employer", "pending", "/pending-approval"],
  ])("sends a signed-in %s (%s) to %s", (role, approval, home) => {
    session.user = { role, approval_status: approval };
    render(<LandingHeader />);
    expect(screen.getByRole("link", { name: "Open app" })).toHaveAttribute("href", home);
    expect(screen.queryByRole("link", { name: "Log in" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Get started" })).not.toBeInTheDocument();
  });
});

describe("Landing page", () => {
  it("sends both hero buttons to signup with the role in the address", () => {
    render(<Landing />);
    expect(screen.getByRole("link", { name: "Find a job" })).toHaveAttribute("href", "/signup?role=seeker");
    expect(screen.getByRole("link", { name: "Hire talent" })).toHaveAttribute("href", "/signup?role=employer");
  });

  it("has one h1, the shared headline, and the two how-it-works rows", () => {
    render(<Landing />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Find jobs.Build skills.Grow your career.");

    const seekers = screen.getByRole("group", { name: "For job seekers" });
    for (const step of ["Build a profile", "Upload your CV", "Get found"]) {
      expect(within(seekers).getByText(step)).toBeInTheDocument();
    }
    const employers = screen.getByRole("group", { name: "For employers" });
    for (const step of ["Post jobs", "Search matches", "Unlock contacts"]) {
      expect(within(employers).getByText(step)).toBeInTheDocument();
    }
    expect(screen.getByText("Short courses to build skills")).toBeInTheDocument();
  });

  it("has the section anchors the nav points to, and the three cards", () => {
    render(<Landing />);
    for (const id of ["how-it-works", "for-job-seekers", "for-employers", "courses", "what-it-is-for"]) {
      expect(document.getElementById(id)).not.toBeNull();
    }
    const sections = within(screen.getByRole("navigation", { name: "Sections" }));
    expect(sections.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([
      "#how-it-works",
      "#for-job-seekers",
      "#for-employers",
      "#courses",
    ]);
    for (const title of ["Get found", "Find the right people", "Build skills"]) {
      expect(screen.getByRole("heading", { level: 3, name: title })).toBeInTheDocument();
    }
    expect(screen.getByText("Details are coming soon.", { exact: false })).toBeInTheDocument();
  });

  it("has no eyebrow chip, and the nav links sit bare on the hero with a hover line", () => {
    render(<Landing />);
    expect(screen.queryByText("Jobs and short courses across Kenya")).not.toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Sections" });
    expect(nav.className).not.toMatch(/(bg-|shadow|border|rounded)/);
    for (const link of within(nav).getAllByRole("link")) {
      expect(link).toHaveClass("nav-link", "text-on-hero");
    }
    expect(screen.getByRole("heading", { level: 1 }).innerHTML).not.toContain("hero-accent");
  });

  it("keeps the footer to three columns of real links", () => {
    render(<Landing />);
    const footer = within(screen.getByRole("contentinfo"));
    for (const col of ["Explore", "Join in", "Good to know"]) {
      expect(footer.getByRole("heading", { name: col })).toBeInTheDocument();
    }
    expect(footer.queryByText(/terms|privacy|contact/i)).toBeNull();
  });

  it("invents no numbers, logos or testimonials, and its footer links stay on this site", () => {
    render(<Landing />);
    const main = screen.getByRole("main");
    expect(main.textContent).not.toMatch(/\d/);
    expect(screen.queryAllByRole("img").map((img) => img.getAttribute("src"))).toEqual(["/images/landing-hero.jpg"]); // the only picture is the hero photo
    const footer = within(screen.getByRole("contentinfo"));
    for (const link of footer.getAllByRole("link")) {
      expect(link.getAttribute("href")).toMatch(/^(#|\/)/);
    }
  });

  it("describes the hero photo in its alt text", () => {
    render(<Landing />);
    expect(document.querySelector('img[src="/images/landing-hero.jpg"]')).toHaveAttribute("alt", "A smiling candidate in a job interview");
  });
});
