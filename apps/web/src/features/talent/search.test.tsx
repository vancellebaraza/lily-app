import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, createApi } from "@/lib/api/client";
import type { Api } from "@/lib/api/client";
import type { SearchResult } from "@/lib/api/types";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "@/lib/api/mock";
import { checkForm, formFromQuery, paramsFromForm, queryFromForm } from "./filters";
import { breakdownOf, fitWord, reasonsFor } from "./reasons";

const { holder, nav } = vi.hoisted(() => ({
  holder: { api: null as unknown as Api },
  nav: { query: "", push: null as unknown as (url: string) => void },
}));
vi.mock("@/lib/api", async (original) => {
  const actual = await original<typeof import("@/lib/api")>();
  return { ...actual, api: new Proxy({}, { get: (_target, key) => Reflect.get(holder.api, key) }) as Api };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: (url: string) => nav.push(url) }),
  usePathname: () => "/employer/talent",
  useSearchParams: () => new URLSearchParams(nav.query),
}));

import { TalentSearchPage } from "./TalentSearchPage";

async function realApi() {
  const api = createApi(createMockFetch(createMemoryStore()));
  await api.login({ email: "employer@lily.test", password: DEMO_PASSWORD });
  return api;
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TalentSearchPage />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  nav.query = "";
  vi.restoreAllMocks();
});

describe("find talent: results", () => {
  it("lists ranked candidates with a score, plain-word reasons and matched skills, and no contact details", async () => {
    holder.api = await realApi();
    nav.query = "skills=excel,inventory&years=3";
    const { container } = show();
    const cards = await screen.findAllByRole("article");
    expect(cards.length).toBeGreaterThan(1);
    const first = within(cards[0]);
    expect(first.getByText(/Match score \d+ out of 100/)).toBeInTheDocument();
    expect(first.getByText(/skills you asked for|the skill you asked for/)).toBeInTheDocument();
    expect(first.getByText(/of experience, meeting your 3\+/)).toBeInTheDocument();
    expect(first.getAllByText(/matches your search/).length).toBeGreaterThan(0);
    const scores = cards.map((card) => Number(within(card).getByText(/Match score/).textContent?.match(/\d+/)?.[0]));
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(container.textContent).not.toMatch(/@mail\.lily\.test|2547111001/);
    expect(within(cards[0]).getByRole("link", { name: /View profile/ })).toHaveAttribute("href", expect.stringContaining("/employer/talent/"));
    expect(within(cards[0]).getByRole("link", { name: /View profile/ })).toHaveAttribute("href", expect.stringContaining("from=skills"));
  });

  it("with no filters it shows everyone who qualifies, best first", async () => {
    holder.api = await realApi();
    show();
    expect((await screen.findAllByRole("article")).length).toBeGreaterThanOrEqual(10);
    expect(screen.getByRole("status")).toHaveTextContent(/candidates shown, best match first/);
  });

  it("pages: 'Show more' appears when there is a next cursor and loads the next page", async () => {
    const pages = [
      { items: [row("a", 90)], next_cursor: "c1" },
      { items: [row("b", 70)], next_cursor: null },
    ];
    const searchCandidates = vi.fn(async (_p: unknown, cursor?: string | null) => (cursor ? pages[1] : pages[0]));
    holder.api = { searchCandidates } as unknown as Api;
    show();
    expect(await screen.findAllByRole("article")).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findAllByRole("article")).toHaveLength(2);
    expect(searchCandidates).toHaveBeenLastCalledWith({}, "c1");
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
  });

  it("empty: says so, and with filters suggests loosening them", async () => {
    holder.api = { searchCandidates: async () => ({ items: [], next_cursor: null }) } as unknown as Api;
    nav.query = "skills=cobol";
    show();
    expect(await screen.findByText("No candidates match")).toBeInTheDocument();
    cleanup();
    nav.query = "";
    show();
    expect(await screen.findByText("No candidates yet")).toBeInTheDocument();
  });

  it("error: a plain message and a retry; 429 says how long to wait", async () => {
    holder.api = { searchCandidates: vi.fn().mockRejectedValue(new ApiError(500, "network_error", "x")) } as unknown as Api;
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t load the results");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    cleanup();
    holder.api = { searchCandidates: vi.fn().mockRejectedValue(new ApiError(429, "rate_limited", "x", {}, 30)) } as unknown as Api;
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("Please wait 30 seconds");
  });

  it("shows a loading state first", async () => {
    holder.api = { searchCandidates: () => new Promise(() => {}) } as unknown as Api;
    show();
    expect(screen.getByRole("status", { name: "Searching" })).toBeInTheDocument();
  });
});

describe("find talent: the form", () => {
  it("adds and removes skills, and a search writes the address", async () => {
    holder.api = { searchCandidates: async () => ({ items: [], next_cursor: null }) } as unknown as Api;
    const push = vi.fn();
    nav.push = push;
    show();
    const u = userEvent.setup();
    await u.type(screen.getByLabelText("Skills"), "Excel, Python{Enter}");
    expect(screen.getByRole("button", { name: "Remove excel" })).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Remove excel" }));
    expect(screen.queryByRole("button", { name: "Remove excel" })).not.toBeInTheDocument();
    await u.type(screen.getByLabelText("Place"), "Nairobi");
    await u.selectOptions(screen.getByLabelText("When can they start?"), "now");
    await u.type(screen.getByLabelText("Years of experience, at least"), "3");
    await u.type(screen.getByLabelText("Most you can pay a month (KES)"), "60000");
    await u.click(screen.getByRole("button", { name: "Search" }));
    expect(push).toHaveBeenCalledWith("/employer/talent?skills=python&location=Nairobi&availability=now&years=3&salary=60000");
  });

  it("refuses a bad number with a message and does not search", async () => {
    holder.api = { searchCandidates: async () => ({ items: [], next_cursor: null }) } as unknown as Api;
    const push = vi.fn();
    nav.push = push;
    show();
    const u = userEvent.setup();
    await u.type(screen.getByLabelText("Years of experience, at least"), "99");
    await u.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByText("Enter a number from 0 to 60.")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });
});

function row(id: string, score: number): SearchResult {
  return {
    candidate_id: id,
    headline: `Candidate ${id}`,
    location: "Nairobi",
    years_experience: 2,
    availability: "now",
    expected_salary: null,
    completeness: 80,
    skills: [{ name: "excel", years: 2 }],
    match: { score, skills: 0, experience: 0, location: 0, salary: 0, quality: 8, matched_skills: [] },
  };
}

describe("filters", () => {
  it("round-trips through the address and drops what makes no sense", () => {
    const form = formFromQuery(new URLSearchParams("skills=Excel, python,excel&availability=never&years=3&salary=60000"));
    expect(form.skills).toEqual(["excel", "python"]);
    expect(form.availability).toBe("");
    expect(queryFromForm(form)).toBe("skills=excel%2Cpython&years=3&salary=60000");
    expect(paramsFromForm(form)).toEqual({ skills: ["excel", "python"], min_experience_years: 3, max_salary: 60000 });
  });

  it("checks the numbers the way the API will", () => {
    expect(checkForm({ ...formFromQuery(new URLSearchParams()), years: "61" }).years).toBeTruthy();
    expect(checkForm({ ...formFromQuery(new URLSearchParams()), salary: "12.5" }).salary).toBeTruthy();
    expect(checkForm({ ...formFromQuery(new URLSearchParams()), years: "2.5", salary: "50,000" })).toEqual({});
  });
});

describe("reasons in plain words", () => {
  const form = formFromQuery(new URLSearchParams("skills=excel,python&years=5&salary=50000&location=Nairobi&availability=now"));
  const result: SearchResult = {
    ...row("x", 72),
    years_experience: 3,
    expected_salary: 45000,
    skills: [{ name: "excel", years: 3 }],
    match: { score: 72, skills: 20, experience: 15, location: 15, salary: 10, quality: 8, matched_skills: ["excel"] },
  };

  it("says what matched, what is missing, and how pay and experience compare", () => {
    const text = reasonsFor(result, form);
    expect(text).toContain("Has 1 of the 2 skills you asked for");
    expect(text).toContain("Does not list: python");
    expect(text).toContain("3 years of experience, under the 5 you asked for");
    expect(text).toContain("Expects KES 45,000, within your KES 50,000");
    expect(text).toContain("Based in Nairobi");
    expect(text).toContain("Available now");
    expect(text).toContain("Profile is 80% complete");
  });

  it("says so when pay is not given, and keeps to the profile line when nothing was asked", () => {
    expect(reasonsFor({ ...result, expected_salary: null }, form)).toContain("Has not said what they expect to be paid");
    expect(reasonsFor(result, formFromQuery(new URLSearchParams()))).toEqual(["Profile is 80% complete"]);
  });

  it("names the fit and lists only parts that gave points", () => {
    expect(fitWord(85)).toBe("Strong match");
    expect(fitWord(30)).toBe("Weak match");
    expect(breakdownOf({ ...result, match: { ...result.match, salary: 0 } }).map((r) => r.label)).toEqual(["Skills", "Experience", "Place", "Profile"]);
  });
});
