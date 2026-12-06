import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const { session, query } = vi.hoisted(() => ({
  session: { user: null as unknown },
  query: { current: {} as Record<string, unknown> },
}));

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
vi.mock("@/features/profile/useProfile", () => ({ useProfile: () => query.current }));
// The two job cards load their own data and are tested in seekerjobs.test.tsx.
vi.mock("@/features/seekerjobs/HomeCards", () => ({
  JobsForYouCard: () => <section aria-label="Jobs for you" />,
  ApplicationsCard: () => <section aria-label="Applications" />,
}));

import { SeekerHome } from "./SeekerHome";

const user = {
  id: "1",
  email: "w@example.com",
  full_name: "Wanjiru Kamau",
  phone: "254712345678",
  role: "seeker",
  email_verified: true,
  approval_status: null,
};

const blank = {
  headline: "",
  summary: "",
  location: "",
  expected_salary: null,
  availability: "now",
  skills: [],
  experience: [],
  education: [],
  completeness: 0,
  cv: null,
};

const complete = {
  ...blank,
  headline: "Electrician",
  summary: "Wiring.",
  location: "Nairobi",
  expected_salary: 60000,
  skills: [{ name: "Wiring", years: 5 }],
  experience: [{ company: "Bright", title: "Electrician", start: "2020-01-01", end: null, description: "" }],
  education: [{ school: "Poly", qualification: "Diploma" }],
  completeness: 100,
  cv: { filename: "cv.pdf", size: 225280, uploaded_at: "2026-01-01T00:00:00Z" },
};

function show(data: object, who: Record<string, unknown> = {}) {
  session.user = { ...user, ...who };
  query.current = { isPending: false, isError: false, isSuccess: true, data, refetch: vi.fn() };
  return render(<SeekerHome />);
}

afterEach(cleanup);

const heading = () => screen.getByRole("heading", { level: 1 });

describe("welcome card", () => {
  it("says Welcome with the first name in italic for a new profile", () => {
    show(blank);
    expect(heading()).toHaveTextContent("Welcome, Wanjiru");
    expect(within(heading()).getByText("Wanjiru").tagName).toBe("EM");
    expect(screen.getByText("A complete profile helps employers find you.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Complete your profile" })).toHaveAttribute("href", "/seeker/profile");
  });

  it("says Welcome back once the profile has something in it", () => {
    show({ ...blank, headline: "Electrician", completeness: 10 });
    expect(heading()).toHaveTextContent("Welcome back, Wanjiru");
  });

  it("at 100 percent says the profile is complete and offers Edit profile", () => {
    show(complete);
    expect(screen.getByText("Your profile is complete.")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Edit profile" }).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByRole("link", { name: "Complete your profile" })).not.toBeInTheDocument();
  });

  it("shows only what the app knows: the API percent, CV and email status", () => {
    show({ ...blank, completeness: 35 }, { email_verified: false });
    const strip = screen.getAllByRole("term").map((t) => [t.textContent, t.nextElementSibling?.textContent]);
    expect(strip).toEqual([
      ["Profile", "35%"],
      ["CV", "Missing"],
      ["Email", "Not yet"],
    ]);
  });

  it("copes with one-letter, non-Latin, emoji and very long first names", () => {
    for (const [full, expected] of [
      ["Q", "Q"],
      ["李 小龍", "李"],
      ["😀🎉 Smith", "😀🎉"],
      [`${"W".repeat(60)} Kamau`, `${"W".repeat(24)}…`],
    ]) {
      const view = show(blank, { full_name: full });
      expect(heading()).toHaveTextContent(`Welcome, ${expected}`);
      view.unmount();
    }
  });
});

describe("home cards", () => {
  it("Your profile: ring, count, three missing items and 'and N more'", () => {
    show({ ...blank, headline: "Electrician", completeness: 10 });
    const card = screen.getByRole("region", { name: "Your profile" });
    expect(within(card).getByRole("meter", { name: "Profile completeness" })).toHaveAttribute("aria-valuenow", "10");
    expect(within(card).getByRole("meter")).toHaveAccessibleName("Profile completeness");
    expect(within(card).getByRole("meter")).toHaveTextContent("1of 8");
    expect(within(card).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Summary",
      "Location",
      "Expected salary",
    ]);
    expect(within(card).getByText("and 4 more")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Add details" })).toHaveAttribute("href", "/seeker/profile");
  });

  it("Your profile at 100: everything is in place", () => {
    show(complete);
    const card = screen.getByRole("region", { name: "Your profile" });
    expect(within(card).getByText("Everything is in place")).toBeInTheDocument();
    expect(within(card).getByRole("meter")).toHaveTextContent("8of 8");
    expect(within(card).queryByText("Still to add")).not.toBeInTheDocument();
  });

  it("Your CV shows the size, a View pill and a quiet Replace", () => {
    show(complete);
    const card = screen.getByRole("region", { name: "Your CV" });
    expect(within(card).getByText("Uploaded, 220 KB")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "View" })).toHaveAttribute("href", "/seeker/profile#cv");
    expect(within(card).getByRole("link", { name: "Replace" })).toHaveAttribute("href", "/seeker/profile#cv");
  });

  it("Your CV with no CV says so", () => {
    show(blank);
    const card = screen.getByRole("region", { name: "Your CV" });
    expect(within(card).getByText("No CV yet")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Add your CV" })).toBeInTheDocument();
  });

  it("only Short courses is still a coming-soon card; Jobs for you and Applications are real and have no Soon chip", () => {
    show(blank);
    const courses = screen.getByRole("region", { name: "Short courses" });
    expect(within(courses).getByText("Short courses are coming soon.")).toBeInTheDocument();
    expect(within(courses).getByText("Soon")).toBeInTheDocument();
    expect(within(courses).queryByRole("link")).not.toBeInTheDocument();
    for (const title of ["Jobs for you", "Applications"]) {
      expect(within(screen.getByRole("region", { name: title })).queryByText("Soon")).not.toBeInTheDocument();
    }
    expect(screen.getAllByText("Soon")).toHaveLength(1);
  });
});

describe("states", () => {
  it("shows a skeleton while loading", () => {
    session.user = user;
    query.current = { isPending: true, isError: false, isSuccess: false };
    render(<SeekerHome />);
    expect(screen.getByRole("status", { name: "Loading your home" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
  });

  it("shows a plain message and Retry on an error", async () => {
    const refetch = vi.fn();
    session.user = user;
    query.current = { isPending: false, isError: true, isSuccess: false, refetch };
    render(<SeekerHome />);
    expect(screen.getByRole("alert")).toHaveTextContent("Check your connection, then try again.");
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
