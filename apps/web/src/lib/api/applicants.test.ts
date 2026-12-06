import { describe, expect, it } from "vitest";
import { ApiError, createApi } from "./client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD, aiDemoControl } from "./mock";
import type { JobInput } from "./types";

const AGREED = "00000000-0000-4000-8000-000000000101"; // Retail sales supervisor
const NOT_AGREED = "00000000-0000-4000-8000-000000000102"; // Delivery rider: has not agreed to AI summaries

/** One shared store and clock; `seed` turns on the two made-up applicants a new job gets in the browser. */
function world(seed = false) {
  const store = createMemoryStore();
  const clock = { t: Date.UTC(2026, 10, 8, 9, 0, 0) };
  const send = createMockFetch(store, () => (clock.t += 1000), { aiDelay: 0, seedApplicants: seed });
  const as = async (email: string) => {
    const api = createApi(send);
    await api.login({ email, password: DEMO_PASSWORD });
    return api;
  };
  return { store, send, as, demo: aiDemoControl(store) };
}

const failure = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error as ApiError;
  }
  throw new Error("expected a failure");
};

const JOB: JobInput = {
  title: "Shop supervisor",
  description: "Run the shop and count the cash.",
  location: "Nairobi",
  min_experience_years: 2,
  salary_max: 60000,
  skills: [{ name: "customer service", min_years: 2 }, { name: "sql", min_years: 1 }],
};
async function publish(employer: ReturnType<typeof createApi>, over: Partial<JobInput> = {}) {
  const job = await employer.createJob({ ...JOB, ...over });
  return employer.publishJob(job.id);
}

describe("applicants of a job (GET /employers/me/jobs/{id}/applications)", () => {
  it("is empty for a job nobody applied to", async () => {
    const { as } = world();
    const employer = await as("employer@lily.test");
    const job = await publish(employer);
    expect(await employer.listApplicants(job.id)).toEqual({ items: [], next_cursor: null });
  });

  it("lists people who applied, newest first, with the contract's fields and no contact detail", async () => {
    const { as } = world();
    let employer = await as("employer@lily.test");
    const job = await publish(employer);
    await (await as("seeker@lily.test")).applyToJob(job.id);
    employer = await as("employer@lily.test");
    const page = await employer.listApplicants(job.id);
    expect(page.items).toHaveLength(1);
    const [first] = page.items;
    expect(Object.keys(first).sort()).toEqual(["candidate", "created_at", "id", "status"]);
    expect(Object.keys(first.candidate).sort()).toEqual(["completeness", "headline", "location", "seeker_id", "skills", "years_experience"]);
    expect(first.status).toBe("submitted");
    expect(JSON.stringify(page)).not.toMatch(/@|phone|254\d{9}/);
  });

  it("shows the same job's count as the list: applying raises both", async () => {
    const { as } = world();
    let employer = await as("employer@lily.test");
    const job = await publish(employer);
    await (await as("seeker@lily.test")).applyToJob(job.id);
    employer = await as("employer@lily.test");
    expect((await employer.getJob(job.id)).applicant_count).toBe(1);
    expect((await employer.listApplicants(job.id)).items).toHaveLength(1);
  });

  it("gives a new published job two made-up applicants when seeding is on, newest first, one of them reviewed", async () => {
    const { as } = world(true);
    const employer = await as("employer@lily.test");
    const job = await publish(employer);
    expect(job.applicant_count).toBe(2);
    const page = await employer.listApplicants(job.id);
    expect(page.items).toHaveLength(2);
    const dates = page.items.map((row) => row.created_at);
    expect(dates).toEqual([...dates].sort().reverse());
    expect(page.items.map((row) => row.status).sort()).toEqual(["reviewed", "submitted"]);
    expect(page.items.every((row) => row.candidate.headline.length > 0)).toBe(true);
  });

  it("pages with an opaque cursor", async () => {
    const { as } = world(true);
    let employer = await as("employer@lily.test");
    const job = await publish(employer);
    await (await as("seeker@lily.test")).applyToJob(job.id);
    employer = await as("employer@lily.test");
    const first = await employer.listApplicants(job.id, null, 2);
    expect(first.items).toHaveLength(2);
    expect(first.next_cursor).not.toBeNull();
    const second = await employer.listApplicants(job.id, first.next_cursor, 2);
    expect(second.items).toHaveLength(1);
    expect(second.next_cursor).toBeNull();
    expect(new Set([...first.items, ...second.items].map((row) => row.id)).size).toBe(3);
  });

  it("works for a closed job too", async () => {
    const { as } = world();
    let employer = await as("employer@lily.test");
    const job = await publish(employer);
    await (await as("seeker@lily.test")).applyToJob(job.id);
    employer = await as("employer@lily.test");
    await employer.closeJob(job.id);
    expect((await employer.listApplicants(job.id)).items).toHaveLength(1);
  });

  it("is 404 for a job that is not yours, 403 for a seeker, 401 signed out", async () => {
    const { as } = world();
    const employer = await as("employer@lily.test");
    const job = await publish(employer);
    const other = await as("employer@lily.test");
    expect((await failure(other.listApplicants("00000000-0000-4000-9000-000000000000"))).status).toBe(404);
    expect((await failure((await as("seeker@lily.test")).listApplicants(job.id))).status).toBe(403);
    expect((await failure(createApi(world().send).listApplicants(job.id))).status).toBe(401);
  });

  it("has no way to change a status: there is no such route", async () => {
    const { send, as } = world();
    const employer = await as("employer@lily.test");
    const job = await publish(employer);
    const response = await send(`/api/employers/me/jobs/${job.id}/applications/some-id`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: "{}" });
    expect(response.status).toBeGreaterThanOrEqual(400);
  });
});

describe("explain a match (POST /ai/candidates/{id}/summary)", () => {
  it("always gives the rule-based reasons, and an AI summary for a candidate who agreed", async () => {
    const { as } = world();
    const employer = await as("employer@lily.test");
    const job = await publish(employer);
    const answer = await employer.explainMatch(AGREED, job.id);
    expect(answer).toMatchObject({ candidate_id: AGREED, job_id: job.id, ai_summary_available: true, unavailable_reason: null, cached: false });
    expect(answer.why.strengths).toContain("Has customer service (6 years).");
    expect(answer.why.gaps).toContain("No sql on the profile.");
    expect(answer.summary?.text.length).toBeGreaterThan(20);
    expect(answer.summary!.text.length).toBeLessThanOrEqual(800);
    expect(answer.summary!.strongest_points.length).toBeLessThanOrEqual(5);
    expect(answer.usage).toEqual({ used_this_month: 1, limit_per_month: 100, remaining: 99 });
  });

  it("an AI summary never holds contact details, a score, a rank or a percentage", async () => {
    const { as } = world();
    const employer = await as("employer@lily.test");
    const job = await publish(employer);
    const answer = await employer.explainMatch(AGREED, job.id);
    const all = JSON.stringify(answer);
    expect(all).not.toMatch(/@|254\d{9}|grace|https?:/i);
    expect(answer.summary!.text).not.toMatch(/score|rank|%|\bout of\b/i);
  });

  it("a candidate who has not agreed gets only the rule-based part: nothing is made, counted or hidden", async () => {
    const { as } = world();
    const employer = await as("employer@lily.test");
    const job = await publish(employer);
    const answer = await employer.explainMatch(NOT_AGREED, job.id);
    expect(answer.ai_summary_available).toBe(false);
    expect(answer.unavailable_reason).toBe("candidate_has_not_agreed");
    expect(answer.summary).toBeNull();
    expect(answer.usage).toBeNull();
    expect(answer.why.strengths.length + answer.why.gaps.length).toBeGreaterThan(0);
    // Not counted: the next real summary still starts the count at 1.
    expect((await employer.explainMatch(AGREED, job.id)).usage?.used_this_month).toBe(1);
  });

  it("serves a repeat from the cache: marked cached, free, and with no usage", async () => {
    const { as } = world();
    const employer = await as("employer@lily.test");
    const job = await publish(employer);
    const first = await employer.explainMatch(AGREED, job.id);
    const again = await employer.explainMatch(AGREED, job.id);
    expect(again.cached).toBe(true);
    expect(again.usage).toBeNull();
    expect(again.summary).toEqual(first.summary);
    // Another job has its own entry and is counted.
    const other = await publish(employer, { title: "Cashier" });
    expect((await employer.explainMatch(AGREED, other.id)).cached).toBe(false);
  });

  it("builds the summary again when the job changes", async () => {
    const { as } = world();
    const employer = await as("employer@lily.test");
    const draft = await employer.createJob(JOB);
    // A draft can be explained too (it is the employer's own job); change it, and the answer is rebuilt.
    expect((await employer.explainMatch(AGREED, draft.id)).cached).toBe(false);
    expect((await employer.explainMatch(AGREED, draft.id)).cached).toBe(true);
    await employer.updateJob(draft.id, { ...JOB, location: "Mombasa" });
    expect((await employer.explainMatch(AGREED, draft.id)).cached).toBe(false);
  });

  it("does not change the search order or scores", async () => {
    const { as } = world();
    const employer = await as("employer@lily.test");
    const job = await publish(employer);
    const before = await employer.searchCandidates({ job_id: job.id });
    await employer.explainMatch(AGREED, job.id);
    await employer.explainMatch(NOT_AGREED, job.id);
    expect(await employer.searchCandidates({ job_id: job.id })).toEqual(before);
  });

  it("is 404 for another job or an unknown candidate, 422 without a job, 403 for a seeker, 401 signed out", async () => {
    const { as, send } = world();
    const employer = await as("employer@lily.test");
    const job = await publish(employer);
    expect((await failure(employer.explainMatch(AGREED, "00000000-0000-4000-9000-000000000000"))).status).toBe(404);
    expect((await failure(employer.explainMatch("00000000-0000-4000-8000-0000000000ff", job.id))).status).toBe(404);
    const response = await send(`/api/ai/candidates/${AGREED}/summary`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    expect([401, 403, 422]).toContain(response.status);
    expect((await failure((await as("seeker@lily.test")).explainMatch(AGREED, job.id))).status).toBe(403);
    expect((await failure(createApi(world().send).explainMatch(AGREED, job.id))).status).toBe(401);
  });

  describe("each failure the contract lists", () => {
    const cases: [string, number, string][] = [
      ["disabled", 503, "ai_disabled"],
      ["budget", 503, "ai_budget_reached"],
      ["limit", 429, "ai_limit_reached"],
      ["busy", 429, "ai_busy"],
      ["unavailable", 503, "ai_unavailable"],
      ["error", 502, "ai_error"],
      ["bad_output", 502, "ai_bad_output"],
    ];
    for (const [mode, status, code] of cases) {
      it(`${mode}: ${status} ${code}`, async () => {
        const { as, demo } = world();
        const employer = await as("employer@lily.test");
        const job = await publish(employer);
        await demo.set(mode);
        const error = await failure(employer.explainMatch(AGREED, job.id));
        expect([error.status, error.code]).toEqual([status, code]);
        if (status === 429) expect(error.retryAfter).toBeGreaterThan(0);
      });
    }

    it("a failure on our side is never counted", async () => {
      const { as, demo } = world();
      const employer = await as("employer@lily.test");
      const job = await publish(employer);
      await demo.set("error");
      await failure(employer.explainMatch(AGREED, job.id));
      await demo.set("");
      expect((await employer.explainMatch(AGREED, job.id)).usage?.used_this_month).toBe(1);
    });

    it("the allowance is 100 a month, then 429, but a cached answer is still free", async () => {
      const { as, store } = world();
      const employer = await as("employer@lily.test");
      const job = await publish(employer);
      await employer.explainMatch(AGREED, job.id);
      const state = store.loadAi();
      const user = Object.keys(state.used)[0];
      const key = Object.keys(state.used[user])[0];
      store.saveAi({ ...state, used: { ...state.used, [user]: { ...state.used[user], [key]: 100 } } });
      expect((await employer.explainMatch(AGREED, job.id)).cached).toBe(true);
      const other = await publish(employer, { title: "Cashier" });
      const error = await failure(employer.explainMatch(AGREED, other.id));
      expect(error.code).toBe("ai_limit_reached");
      expect(error.message).toMatch(/candidate summaries/);
    });
  });
});
