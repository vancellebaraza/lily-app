import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CompanyProfile } from "@/lib/api/types";

const { session, query, jobs } = vi.hoisted(() => ({
  session: { user: null as unknown },
  query: { current: {} as Record<string, unknown> },
  jobs: { current: {} as Record<string, unknown> },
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
vi.mock("./useCompany", () => ({ useCompany: () => query.current }));
vi.mock("@/features/jobs/useJobs", () => ({ useAllJobs: () => jobs.current }));

import { EmployerHome } from "./EmployerHome";

const user = {
  id: "2",
  email: "e@example.com",
  full_name: "Otieno Traders",
  phone: "254723456789",
  role: "employer",
  email_verified: true,
  approval_status: "approved",
};

const demo: CompanyProfile = { company_name: "Otieno Traders", industry: "", size: "", location: "", website: "", description: "" };
const full: CompanyProfile = {
  company_name: "Otieno Traders",
  industry: "Retail",
  size: "11-50",
  location: "Nairobi",
  website: "https://otieno.example.com",
  description: "Hardware.",
};

const row = (id: string, status: string) => ({ id, title: `Job ${id}`, status });
const noJobs = { isPending: false, isError: false, isSuccess: true, data: { items: [], capped: false }, refetch: vi.fn() };

function show(data: CompanyProfile, who: Record<string, unknown> = {}) {
  session.user = { ...user, ...who };
  jobs.current = noJobs;
  query.current = { isPending: false, isError: false, isSuccess: true, data, refetch: vi.fn() };
  return render(<EmployerHome />);
}

afterEach(cleanup);
const heading = () => screen.getByRole("heading", { level: 1 });

describe("employer welcome card", () => {
  it("says Welcome, with the first name in italic, and asks for company details while incomplete", () => {
    show(demo);
    expect(heading()).toHaveTextContent("Welcome, Otieno");
    expect(within(heading()).getByText("Otieno").tagName).toBe("EM");
    expect(screen.getByText("Add your company details so candidates know who you are.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Set up your company" })).toHaveAttribute("href", "/employer/company");
    expect(document.querySelector("section[aria-labelledby=welcome-title] img")).toHaveAttribute("src", "/images/dashboard-banner.jpg");
  });

  it("when complete says so and the pill becomes Edit company profile", () => {
    show(full);
    expect(screen.getByText("Your company profile is complete.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Set up your company" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Edit company profile" }).length).toBeGreaterThanOrEqual(1);
  });

  it("the three stats are Approval, Company profile (n of 6 from the helper) and Email", () => {
    show(demo);
    const strip = screen.getAllByRole("term").map((t) => [t.textContent, t.nextElementSibling?.textContent]);
    expect(strip).toEqual([
      ["Approval", "Approved"],
      ["Company profile", "1 of 6"],
      ["Email", "Verified"],
    ]);
    cleanup();
    show(full, { email_verified: false });
    expect(screen.getAllByRole("term").map((t) => t.nextElementSibling?.textContent)).toEqual(["Approved", "6 of 6", "Not yet"]);
  });

  it("copes with one-letter, non-Latin, emoji and very long first names", () => {
    for (const [full_name, expected] of [
      ["Q", "Q"],
      ["李 小龍", "李"],
      ["😀🎉 Traders", "😀🎉"],
      [`${"W".repeat(60)} Ltd`, `${"W".repeat(24)}…`],
    ]) {
      const view = show(demo, { full_name });
      expect(heading()).toHaveTextContent(`Welcome, ${expected}`);
      view.unmount();
    }
  });
});

describe("employer cards", () => {
  it("Your company: ring with n of 6, three missing fields and 'and N more', Add details", () => {
    show(demo);
    const card = screen.getByRole("region", { name: "Your company" });
    expect(within(card).getByRole("meter", { name: "Company profile completeness" })).toHaveAttribute("aria-valuenow", "17");
    expect(within(card).getByRole("meter")).toHaveTextContent("1of 6");
    expect(within(card).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Industry", "Company size", "Location"]);
    expect(within(card).getByText("and 2 more")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Add details" })).toHaveAttribute("href", "/employer/company");
  });

  it("Your company when complete: everything is in place and a quiet Edit company profile", () => {
    show(full);
    const card = screen.getByRole("region", { name: "Your company" });
    expect(within(card).getByText("Everything is in place")).toBeInTheDocument();
    expect(within(card).getByRole("meter")).toHaveTextContent("6of 6");
    expect(within(card).queryByText("Still to add")).not.toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Edit company profile" })).toBeInTheDocument();
  });

  it("Next step is a plain line with no button or link, and no longer says search is coming", () => {
    show(demo);
    const card = screen.getByRole("region", { name: "Next step" });
    expect(within(card).getByText(/Post a job, then search for candidates matched to it/)).toBeInTheDocument();
    expect(card.textContent).not.toMatch(/coming soon/i);
    expect(card.textContent).not.toMatch(/candidate search are coming soon/);
    expect(within(card).queryByRole("link")).not.toBeInTheDocument();
    expect(within(card).queryByRole("button")).not.toBeInTheDocument();
  });

  it("Find talent is a real card with a link to the search page, not a Soon card", () => {
    show(demo);
    const card = screen.getByRole("region", { name: "Find talent" });
    expect(within(card).queryByText("Soon")).not.toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Search candidates" })).toHaveAttribute("href", "/employer/talent");
  });

  it("Unlocked contacts is still a Soon card with a chip, no buttons and no numbers", () => {
    show(demo);
    const card = screen.getByRole("region", { name: "Unlocked contacts" });
    expect(within(card).getByText("Soon")).toBeInTheDocument();
    expect(within(card).queryByRole("link")).not.toBeInTheDocument();
    expect(within(card).queryByRole("button")).not.toBeInTheDocument();
    expect(card.textContent).not.toMatch(/\d/);
  });

  it("Your jobs is a real card, not a Soon card: a first-job prompt when there are none", () => {
    show(demo);
    const card = screen.getByRole("region", { name: "Your jobs" });
    expect(within(card).queryByText("Soon")).not.toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Post your first job" })).toHaveAttribute("href", "/employer/jobs/new");
  });

  it("Your jobs counts published, drafts and closed and links to the list", () => {
    show(demo);
    cleanup();
    jobs.current = { ...noJobs, data: { items: [row("1", "open"), row("2", "open"), row("3", "draft"), row("4", "closed")], capped: false } };
    render(<EmployerHome />);
    const card = screen.getByRole("region", { name: "Your jobs" });
    expect(card).toHaveTextContent("2 published");
    expect(card).toHaveTextContent("1 draft");
    expect(card).toHaveTextContent("1 closed");
    expect(within(card).getByRole("link", { name: "Manage jobs" })).toHaveAttribute("href", "/employer/jobs");
  });

  it("Your jobs loads and fails on its own: the rest of Home still shows", async () => {
    show(demo);
    cleanup();
    jobs.current = { isPending: true, isError: false, isSuccess: false };
    render(<EmployerHome />);
    expect(within(screen.getByRole("region", { name: "Your jobs" })).getByRole("status", { name: "Loading your jobs" })).toBeInTheDocument();
    cleanup();
    const refetch = vi.fn();
    jobs.current = { isPending: false, isError: true, isSuccess: false, refetch };
    render(<EmployerHome />);
    const card = screen.getByRole("region", { name: "Your jobs" });
    expect(card).toHaveTextContent("We couldn’t load your jobs.");
    await userEvent.click(within(card).getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("region", { name: "Your company" })).toBeInTheDocument();
  });
});

describe("employer home states", () => {
  it("shows a skeleton while loading", () => {
    session.user = user;
    jobs.current = noJobs;
    query.current = { isPending: true, isError: false, isSuccess: false };
    render(<EmployerHome />);
    expect(screen.getByRole("status", { name: "Loading your home" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
  });

  it("shows a plain message and Retry on an error", async () => {
    const refetch = vi.fn();
    session.user = user;
    jobs.current = noJobs;
    query.current = { isPending: false, isError: true, isSuccess: false, refetch };
    render(<EmployerHome />);
    expect(screen.getByRole("alert")).toHaveTextContent("Check your connection, then try again.");
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
