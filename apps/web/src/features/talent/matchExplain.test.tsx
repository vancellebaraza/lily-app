import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, createApi } from "@/lib/api/client";
import type { Api } from "@/lib/api/client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "@/lib/api/mock";
import type { MatchExplanation } from "@/lib/api/types";

const { holder } = vi.hoisted(() => ({ holder: { api: null as unknown as Api } }));
vi.mock("@/lib/api", async (original) => {
  const actual = await original<typeof import("@/lib/api")>();
  return { ...actual, aiDemo: null, api: new Proxy({}, { get: (_target, key) => Reflect.get(holder.api, key) }) as Api };
});

import { describeMatchError } from "./matchMessages";
import { MatchExplain } from "./MatchExplain";

const AGREED = "00000000-0000-4000-8000-000000000101";
const NOT_AGREED = "00000000-0000-4000-8000-000000000102";

async function employerWithJob() {
  const api = createApi(createMockFetch(createMemoryStore(), Date.now, { aiDelay: 0 }));
  await api.login({ email: "employer@lily.test", password: DEMO_PASSWORD });
  const job = await api.createJob({ title: "Shop supervisor", description: "Run the shop.", location: "Nairobi", min_experience_years: 2, skills: [{ name: "customer service", min_years: 2 }, { name: "sql", min_years: 1 }] });
  await api.publishJob(job.id);
  holder.api = api;
  return { api, job };
}

function show(candidateId: string, jobId: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <MatchExplain candidateId={candidateId} jobId={jobId} />
    </QueryClientProvider>,
  );
  return { client, ...view };
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const apiError = (status: number, code: string, message: string, retryAfter: number | null = null) => new ApiError(status, code as never, message, {}, retryAfter);
const answer = (over: Partial<MatchExplanation> = {}): MatchExplanation => ({
  candidate_id: AGREED,
  job_id: "j",
  why: { strengths: ["Has python (3 years)."], gaps: ["No sql on the profile."] },
  ai_summary_available: true,
  unavailable_reason: null,
  summary: { text: "A careful supervisor.", strongest_points: ["Led a team"], gaps: ["No sql"] },
  cached: false,
  usage: { used_this_month: 1, limit_per_month: 100, remaining: 99 },
  ...over,
});
/** An API that answers the job read and then whatever the test wants for the summary. */
function stubbed(explain: () => Promise<MatchExplanation>) {
  holder.api = {
    getJob: async () => ({ id: "j", title: "Shop supervisor", status: "open" }),
    explainMatch: explain,
  } as unknown as Api;
}

describe("Explain this match", () => {
  it("is a button first: nothing is asked until it is pressed", async () => {
    const { job } = await employerWithJob();
    const spy = vi.spyOn(holder.api, "explainMatch");
    show(AGREED, job.id);
    expect(await screen.findByRole("button", { name: "Explain this match" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Fit for “Shop supervisor”" })).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();
  });

  it("shows the rule-based reasons and a clearly labelled AI summary when it is available", async () => {
    const { job } = await employerWithJob();
    show(AGREED, job.id);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Explain this match" }));
    expect(await screen.findByRole("heading", { name: "Why they fit this job" })).toHaveFocus();
    expect(screen.getByText("Worked out from the profile and the job. Not written by AI.")).toBeInTheDocument();
    expect(screen.getByText("Has customer service (6 years).")).toBeInTheDocument();
    expect(screen.getByText("No sql on the profile.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "AI-written summary" })).toBeInTheDocument();
    expect(screen.getByText(/does not change the match score or the order of results/)).toBeInTheDocument();
    expect(screen.getByText("99 of 100 summaries left this month.")).toBeInTheDocument();
    expect(screen.queryByText(/not available for this candidate/)).not.toBeInTheDocument();
    // The button is gone once there is an answer.
    expect(screen.queryByRole("button", { name: "Explain this match" })).not.toBeInTheDocument();
  });

  it("asks for no contact detail and shows none", async () => {
    const { job } = await employerWithJob();
    const { container } = show(AGREED, job.id);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Explain this match" }));
    await screen.findByRole("heading", { name: "AI-written summary" });
    expect(container.querySelector("input, textarea")).toBeNull();
    expect(container.textContent).not.toMatch(/@|254\d{9}|\bemail\b|\bphone\b/i);
  });

  it("when the AI summary is not available it shows only the rule-based part and one quiet line", async () => {
    const { job } = await employerWithJob();
    show(NOT_AGREED, job.id);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Explain this match" }));
    await screen.findByRole("heading", { name: "Why they fit this job" });
    expect(screen.getByText("An AI summary is not available for this candidate.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "AI-written summary" })).not.toBeInTheDocument();
    // It never says something was hidden, withheld or went wrong, and never says why.
    const card = screen.getByRole("region", { name: /Fit for/ });
    expect(card.textContent).not.toMatch(/hidden|withheld|error|mistake|sorry|agreed|consent|failed/i);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("a cached answer says so and shows no allowance line", async () => {
    stubbed(async () => answer({ cached: true, usage: null }));
    show(AGREED, "j");
    await userEvent.setup().click(await screen.findByRole("button", { name: "Explain this match" }));
    expect(await screen.findByText("Shown from an earlier request. It did not use any of your allowance.")).toBeInTheDocument();
    expect(screen.queryByText(/summaries left/)).not.toBeInTheDocument();
  });

  it("keeps the answer when the page is opened again, with no new request", async () => {
    stubbed(async () => answer());
    const first = show(AGREED, "j");
    await userEvent.setup().click(await screen.findByRole("button", { name: "Explain this match" }));
    await screen.findByRole("heading", { name: "AI-written summary" });
    const spy = vi.spyOn(holder.api, "explainMatch");
    first.unmount();
    render(
      <QueryClientProvider client={first.client}>
        <MatchExplain candidateId={AGREED} jobId="j" />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("heading", { name: "AI-written summary" })).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();
  });

  it("says it is working while the answer takes its time", async () => {
    stubbed(() => new Promise(() => {}));
    show(AGREED, "j");
    await userEvent.setup().click(await screen.findByRole("button", { name: "Explain this match" }));
    expect(await screen.findByText(/Reading the profile against the job/)).toBeInTheDocument();
  });

  it("is left out when the job is not the employer's (404) so nothing can be asked", async () => {
    await employerWithJob();
    show(AGREED, "00000000-0000-4000-9000-000000000000");
    await waitFor(() => expect(screen.queryByRole("region")).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Explain this match" })).not.toBeInTheDocument();
  });

  describe("each failure, in words", () => {
    const run = async (error: ApiError) => {
      stubbed(async () => {
        throw error;
      });
      show(AGREED, "j");
      await userEvent.setup().click(await screen.findByRole("button", { name: "Explain this match" }));
      return within(await screen.findByRole("alert"));
    };

    it("429 limit: the server's sentence plus the wait in words, and no retry", async () => {
      const alert = await run(apiError(429, "ai_limit_reached", "You have used all 100 of your candidate summaries for this month. Your allowance starts again on 01 December 2026.", 22 * 86400));
      expect(alert.getByText("You have used this month’s summaries")).toBeInTheDocument();
      expect(alert.getByText(/starts again on 01 December 2026\. That is in about 22 days\./)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Explain this match" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    });

    it("429 busy: one at a time, with the wait, and Try again", async () => {
      const alert = await run(apiError(429, "ai_busy", "You already have an AI request running.", 10));
      expect(alert.getByText("One at a time")).toBeInTheDocument();
      expect(alert.getByText(/Try again in 10 seconds/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    });

    it("503 switched off: the server's sentence, nothing about the employer's profile view being broken", async () => {
      const alert = await run(apiError(503, "ai_disabled", "The AI helper is switched off at the moment. Please try again later."));
      expect(alert.getByText("Explaining a match isn’t available right now")).toBeInTheDocument();
      expect(alert.getByText(/switched off at the moment/)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    });

    it("503 budget: same, in its own words", async () => {
      const alert = await run(apiError(503, "ai_budget_reached", "The AI helper has reached its limit for this month. It will be back next month."));
      expect(alert.getByText(/reached its limit for this month/)).toBeInTheDocument();
    });

    it("502: try again, and says it did not use the allowance", async () => {
      const alert = await run(apiError(502, "ai_error", "The AI helper could not finish this request. Please try again later."));
      expect(alert.getByText("That didn’t work this time")).toBeInTheDocument();
      expect(alert.getByText(/did not use any of your allowance/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    });

    it("503 busy and 502 unusable answer also offer Try again", async () => {
      expect(describeMatchError(apiError(503, "ai_unavailable", "x")).canRetry).toBe(true);
      expect(describeMatchError(apiError(502, "ai_bad_output", "x")).canRetry).toBe(true);
    });

    it("404 says it can't be explained and does not offer a retry", async () => {
      const alert = await run(apiError(404, "not_found", "x"));
      expect(alert.getByText("We can’t explain this one")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    });

    it("no connection says so", async () => {
      const alert = await run(apiError(0, "network_error", "x"));
      expect(alert.getByText("No connection")).toBeInTheDocument();
    });

    it("Try again asks again and shows the answer", async () => {
      let calls = 0;
      stubbed(async () => {
        calls += 1;
        if (calls === 1) throw apiError(502, "ai_error", "The AI helper could not finish this request. Please try again later.");
        return answer();
      });
      show(AGREED, "j");
      const user = userEvent.setup();
      await user.click(await screen.findByRole("button", { name: "Explain this match" }));
      await user.click(await screen.findByRole("button", { name: "Try again" }));
      expect(await screen.findByRole("heading", { name: "AI-written summary" })).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });
});
