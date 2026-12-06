import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, createApi } from "@/lib/api/client";
import type { Api } from "@/lib/api/client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "@/lib/api/mock";
import type { Applicant } from "@/lib/api/types";

const { holder } = vi.hoisted(() => ({ holder: { api: null as unknown as Api } }));
vi.mock("@/lib/api", async (original) => {
  const actual = await original<typeof import("@/lib/api")>();
  return { ...actual, aiDemo: null, api: new Proxy({}, { get: (_target, key) => Reflect.get(holder.api, key) }) as Api };
});

import { ApplicantsPage } from "./ApplicantsPage";
import { describeApplicantsError } from "./messages";

function show(id: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ApplicantsPage id={id} />
    </QueryClientProvider>,
  );
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const apiError = (status: number, code: string, message: string, retryAfter: number | null = null) => new ApiError(status, code as never, message, {}, retryAfter);
const applicant = (n: number, over: Partial<Applicant> = {}): Applicant => ({
  id: `a${n}`,
  status: "submitted",
  created_at: `2026-11-0${Math.min(n, 9)}T08:00:00.000Z`,
  candidate: { seeker_id: `s${n}`, headline: `Cashier ${n}`, location: "Nairobi", years_experience: 3, skills: [{ name: "till", years: 2 }], completeness: 80 },
  ...over,
});
const openJob = { id: "j1", title: "Shop supervisor", status: "open" };
function stub(parts: Record<string, unknown>) {
  holder.api = { getJob: async () => openJob, ...parts } as unknown as Api;
}

describe("the applicants of a job", () => {
  it("lists them with headline, place, years, applied date and a status word, each linking to the candidate page with this job as context", async () => {
    stub({ listApplicants: async () => ({ items: [applicant(2, { status: "reviewed" }), applicant(1)], next_cursor: null }) });
    show("j1");
    const rows = await screen.findAllByRole("article");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByRole("link", { name: "Cashier 2" })).toHaveAttribute("href", "/employer/talent/s2?job=j1&ctx=applicants");
    expect(within(rows[0]).getByText("Reviewed")).toBeInTheDocument();
    expect(within(rows[0]).getByText("Applied 2 Nov 2026")).toBeInTheDocument();
    expect(within(rows[0]).getByText("Nairobi · 3 years of experience")).toBeInTheDocument();
    expect(within(rows[1]).getByText("New")).toBeInTheDocument();
    expect(screen.getByText("2 applicants, newest first")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Applicants" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Shop supervisor" })).toHaveAttribute("href", "/employer/jobs/j1");
  });

  it("is read only: no button changes a status, and it shows no email, phone or match score", async () => {
    stub({ listApplicants: async () => ({ items: [applicant(1)], next_cursor: null }) });
    const { container } = show("j1");
    await screen.findAllByRole("article");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(container.textContent).not.toMatch(/@|254\d{9}|score|match/i);
  });

  it("shows a skeleton, then the empty state with a way onward", async () => {
    stub({ listApplicants: async () => ({ items: [], next_cursor: null }) });
    show("j1");
    expect(screen.getByRole("status", { name: "Loading the applicants" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "No one has applied yet" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Find talent" })).toHaveAttribute("href", "/employer/talent?job=j1");
  });

  it("an error says so and Try again asks again", async () => {
    let calls = 0;
    stub({
      listApplicants: async () => {
        calls += 1;
        if (calls === 1) throw apiError(500, "internal_error", "x");
        return { items: [applicant(1)], next_cursor: null };
      },
    });
    show("j1");
    expect(await screen.findByRole("heading", { name: "We couldn’t load the applicants" })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findAllByRole("article")).toHaveLength(1);
  });

  it("Show more loads the next page and keeps what is shown; a failed one says so without losing the list", async () => {
    const listApplicants = vi.fn(async (_id: string, cursor?: string | null) => {
      if (!cursor) return { items: [applicant(3), applicant(2)], next_cursor: "c2" };
      if (cursor === "c2") throw apiError(500, "internal_error", "x");
      return { items: [applicant(1)], next_cursor: null };
    });
    stub({ listApplicants });
    show("j1");
    const user = userEvent.setup();
    expect(await screen.findAllByRole("article")).toHaveLength(2);
    expect(screen.getByText("2 applicants so far, newest first")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByText("We couldn’t load more applicants. Check your connection, then try again.")).toBeInTheDocument();
    expect(screen.getAllByRole("article")).toHaveLength(2);
  });

  it("Show more adds the next page", async () => {
    stub({
      listApplicants: async (_id: string, cursor?: string | null) =>
        cursor ? { items: [applicant(1)], next_cursor: null } : { items: [applicant(3), applicant(2)], next_cursor: "c2" },
    });
    show("j1");
    await screen.findAllByRole("article");
    await userEvent.setup().click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByText("3 applicants, newest first")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
  });

  it("a draft job says applicants will show after it is published", async () => {
    holder.api = { getJob: async () => ({ ...openJob, status: "draft" }), listApplicants: async () => ({ items: [], next_cursor: null }) } as unknown as Api;
    show("j1");
    expect(await screen.findByText(/This job is a draft/)).toBeInTheDocument();
  });

  it("a job that is not yours says it can't be found", async () => {
    holder.api = {
      getJob: async () => {
        throw apiError(404, "not_found", "x");
      },
      listApplicants: async () => {
        throw apiError(404, "not_found", "x");
      },
    } as unknown as Api;
    show("nope");
    expect(await screen.findByRole("heading", { name: "We couldn’t find this job" })).toBeInTheDocument();
  });

  it("a person with no headline still gets a readable row", async () => {
    stub({ listApplicants: async () => ({ items: [applicant(1, { candidate: { seeker_id: "s1", headline: "", location: "", years_experience: 0, skills: [], completeness: 0 } })], next_cursor: null }) });
    show("j1");
    expect(await screen.findByRole("link", { name: "Applicant with no headline" })).toBeInTheDocument();
  });

  it("reads real mock data end to end", async () => {
    const api = createApi(createMockFetch(createMemoryStore(), Date.now, { aiDelay: 0, seedApplicants: true }));
    await api.login({ email: "employer@lily.test", password: DEMO_PASSWORD });
    const made = await api.createJob({ title: "Cashier", description: "Handle the till." });
    const job = await api.publishJob(made.id);
    holder.api = api;
    show(job.id);
    expect(await screen.findAllByRole("article")).toHaveLength(2);
    expect(screen.getByText("2 applicants, newest first")).toBeInTheDocument();
  });
});

describe("the words for a failed read", () => {
  it("429 gives the wait, anything else says check the connection", () => {
    expect(describeApplicantsError(apiError(429, "rate_limited", "x", 30))).toBe("Too many requests. Please wait 30 seconds and try again.");
    expect(describeApplicantsError(apiError(429, "rate_limited", "x"))).toContain("wait a moment");
    expect(describeApplicantsError(apiError(500, "internal_error", "x"))).toBe("Check your connection, then try again.");
  });
});
