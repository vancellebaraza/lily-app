import { describe, expect, it } from "vitest";
import { ApiError, createApi } from "./client";
import { aiDemoControl, createMemoryStore, createMockFetch, DEMO_PASSWORD } from "./mock";
import type { AiDemo } from "./mock";
import type { JobInput } from "./types";

const NOTES = {
  role: "shop supervisor",
  duties: "Open and close the shop\nCount the cash each evening",
  must_haves: "customer service, cash handling",
};

let demo: AiDemo;
async function setup(email = "employer@lily.test") {
  const store = createMemoryStore();
  const clock = { t: Date.UTC(2026, 10, 8, 9, 0, 0) };
  demo = aiDemoControl(store);
  const send = createMockFetch(store, () => clock.t, { aiDelay: 0 });
  const api = createApi(send);
  await api.login({ email, password: DEMO_PASSWORD });
  return { api, store, send, clock };
}
const failure = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error as ApiError;
  }
  throw new Error("expected a failure");
};
const JOB: JobInput = { title: "Shop supervisor", description: "Run the shop.", location: "Nairobi", min_experience_years: 2, salary_max: 60000, skills: [{ name: "Cash Handling", min_years: 1 }, { name: "excel", min_years: 3 }] };

describe("mock employer jobs", () => {
  it("creates a draft, normalises skills (lower case, most years first) and lists it", async () => {
    const { api } = await setup();
    const job = await api.createJob(JOB);
    expect(job).toMatchObject({ title: "Shop supervisor", status: "draft", applicant_count: 0, salary_max: 60000, min_experience_years: 2 });
    expect(job.skills).toEqual([{ name: "excel", min_years: 3 }, { name: "cash handling", min_years: 1 }]);
    const list = await api.listJobs();
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).not.toHaveProperty("description");
    expect(list.items[0]).not.toHaveProperty("skills");
    expect(list.next_cursor).toBeNull();
    expect(await api.getJob(job.id)).toMatchObject({ id: job.id, description: "Run the shop." });
  });

  it("lists newest first and pages with a cursor", async () => {
    const { api, clock } = await setup();
    for (let i = 1; i <= 3; i++) {
      clock.t += 1000;
      await api.createJob({ title: `Job ${i}` });
    }
    const first = await api.listJobs();
    expect(first.items.map((j) => j.title)).toEqual(["Job 3", "Job 2", "Job 1"]);
    expect((await api.listAllJobs()).items).toHaveLength(3);
  });

  it("checks every field of the contract with a message under the field", async () => {
    const { api } = await setup();
    const bad = await failure(
      api.createJob({ title: "  ", description: "x".repeat(5001), location: "y".repeat(101), min_experience_years: 61, salary_max: 10_000_001, skills: [{ name: "a", min_years: 1 }, { name: "A ", min_years: 2 }] }),
    );
    expect(bad.status).toBe(422);
    expect(Object.keys(bad.fields).sort()).toEqual(["description", "location", "min_experience_years", "salary_max", "skills", "title"]);
    expect((await failure(api.createJob({ title: "x", min_experience_years: 1.25 }))).fields).toHaveProperty("min_experience_years");
    expect((await failure(api.createJob({ title: "x", skills: Array.from({ length: 21 }, (_, i) => ({ name: `s${i}`, min_years: 0 })) }))).fields).toHaveProperty("skills");
    // Unknown fields (status, employer_id) are refused.
    const extra = await failure(api.createJob({ title: "x", status: "open" } as unknown as JobInput));
    expect(extra.fields).toHaveProperty("status");
  });

  it("publish: draft to open; again is 409; no description is 422 with fields", async () => {
    const { api } = await setup();
    const job = await api.createJob(JOB);
    expect((await api.publishJob(job.id)).status).toBe("open");
    expect((await failure(api.publishJob(job.id))).status).toBe(409);
    const bare = await api.createJob({ title: "No text" });
    const refused = await failure(api.publishJob(bare.id));
    expect(refused).toMatchObject({ status: 422 });
    expect(refused.fields).toHaveProperty("description");
    expect((await api.getJob(bare.id)).status).toBe("draft");
  });

  it("close: open to closed; a draft or a closed job is 409; a closed job cannot be edited", async () => {
    const { api } = await setup();
    const job = await api.createJob(JOB);
    expect((await failure(api.closeJob(job.id))).status).toBe(409);
    await api.publishJob(job.id);
    expect((await api.closeJob(job.id)).status).toBe("closed");
    expect((await failure(api.closeJob(job.id))).status).toBe(409);
    expect((await failure(api.updateJob(job.id, JOB))).status).toBe(409);
    expect((await failure(api.publishJob(job.id))).status).toBe(409);
  });

  it("update replaces the whole job, skills included; an open job cannot lose its description", async () => {
    const { api } = await setup();
    const job = await api.createJob(JOB);
    const next = await api.updateJob(job.id, { title: "Senior supervisor" });
    expect(next).toMatchObject({ title: "Senior supervisor", description: "", location: "", salary_max: null, min_experience_years: 0, skills: [] });
    await api.updateJob(job.id, { title: "Senior supervisor", description: "Lead the team." });
    await api.publishJob(job.id);
    const refused = await failure(api.updateJob(job.id, { title: "Senior supervisor", description: "  " }));
    expect(refused.status).toBe(422);
    expect(refused.fields).toHaveProperty("description");
    expect((await api.updateJob(job.id, { title: "Senior supervisor", description: "Lead well." })).status).toBe("open");
  });

  it("pending and rejected employers get not_approved, seekers forbidden, signed-out 401", async () => {
    for (const email of ["peter@kamau-hardware.lily.test", "hassan@dukawalla.lily.test"]) {
      const { api } = await setup(email);
      const error = await failure(api.listJobs());
      expect(error).toMatchObject({ status: 403, code: "not_approved" });
      expect((await failure(api.createJob(JOB))).code).toBe("not_approved");
    }
    const { api: seeker } = await setup("seeker@lily.test");
    expect((await failure(seeker.listJobs())).code).toBe("forbidden");
    const signedOut = createApi(createMockFetch(createMemoryStore(), Date.now, { aiDelay: 0 }));
    expect((await failure(signedOut.listJobs())).status).toBe(401);
  });

  it("another employer's job is 404 on every route", async () => {
    const { api, send } = await setup();
    const job = await api.createJob(JOB);
    // Approve a second employer through the admin, then ask for the first one's job.
    const admin = createApi(send);
    await admin.login({ email: "admin@lily.test", password: DEMO_PASSWORD });
    await admin.approveEmployer("00000000-0000-4000-8000-000000000021");
    const other = createApi(send);
    await other.login({ email: "peter@kamau-hardware.lily.test", password: DEMO_PASSWORD });
    expect((await other.listJobs()).items).toEqual([]);
    for (const call of [() => other.getJob(job.id), () => other.updateJob(job.id, JOB), () => other.publishJob(job.id), () => other.closeJob(job.id)]) {
      expect((await failure(call())).status).toBe(404);
    }
  });
});

describe("mock AI job draft", () => {
  it("fills only what the notes say: no pay, no benefits, no invented years; a placeholder for what is missing", async () => {
    const { api } = await setup();
    const draft = await api.draftJob(NOTES);
    expect(draft.title).toBe("Shop supervisor");
    expect(draft.salary_max).toBeNull();
    expect(draft.min_experience_years).toBe(0);
    expect(draft.skills).toEqual([{ name: "customer service", min_years: 0 }, { name: "cash handling", min_years: 0 }]);
    expect(draft.description).not.toMatch(/KES|salary|pay|benefit|insurance|medical|bonus|allowance/i);
    expect(draft.location).toBe("[add detail]");
    expect(draft.placeholders).toEqual(expect.arrayContaining(["location", "description"]));
    expect(draft.description).toContain("[add detail]");
    expect(draft.usage).toEqual({ used_this_month: 1, limit_per_month: 20, remaining: 19 });
  });

  it("uses a figure from the pay note, and years only when the notes say years", async () => {
    const { api } = await setup();
    const draft = await api.draftJob({ ...NOTES, location: "Nairobi", must_haves: "customer service, 3 years in retail", pay: "KES 40,000 to 60,000 a month", duties: "Run the floor, full-time, weekdays" });
    expect(draft.salary_max).toBe(60000);
    expect(draft.min_experience_years).toBe(3);
    expect(draft.location).toBe("Nairobi");
    expect(draft.placeholders).toEqual([]);
    expect(draft.description).not.toContain("[add detail]");
  });

  it("a draft is not saved: nothing appears in the jobs list", async () => {
    const { api } = await setup();
    await api.draftJob(NOTES);
    expect((await api.listJobs()).items).toEqual([]);
  });

  it("checks the notes", async () => {
    const { api } = await setup();
    const bad = await failure(api.draftJob({ role: "", duties: "" }));
    expect(bad.status).toBe(422);
    expect(Object.keys(bad.fields).sort()).toEqual(["duties", "role"]);
  });

  it("is for approved employers only", async () => {
    const { api: seeker } = await setup("seeker@lily.test");
    expect((await failure(seeker.draftJob(NOTES))).code).toBe("forbidden");
    const { api: pending } = await setup("peter@kamau-hardware.lily.test");
    expect((await failure(pending.draftJob(NOTES))).code).toBe("not_approved");
  });

  it("each demo switch gives the contract's status, code and wording; failures are never counted", async () => {
    const { api } = await setup();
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
      await demo.set(mode);
      const error = await failure(api.draftJob(NOTES));
      expect([error.status, error.code]).toEqual([status, code]);
      if (mode === "limit") expect(error.retryAfter).toBeGreaterThan(0);
    }
    await demo.set("");
    expect((await api.draftJob(NOTES)).usage.used_this_month).toBe(1);
  });

  it("the [demo:...] phrase in the duties forces one failure for that request only", async () => {
    const { api } = await setup();
    expect((await failure(api.draftJob({ ...NOTES, duties: "Open the shop [demo:error]" }))).code).toBe("ai_error");
    expect((await failure(api.draftJob({ ...NOTES, duties: "Open the shop [demo:limit]" }))).code).toBe("ai_limit_reached");
    expect((await failure(api.draftJob({ ...NOTES, duties: "Open the shop [demo:unavailable]" }))).code).toBe("ai_unavailable");
    const ok = await api.draftJob({ ...NOTES, duties: "Open the shop" });
    expect(ok.usage.used_this_month).toBe(1);
  });

  it("the 21st draft in a month is 429 with the date the allowance returns", async () => {
    const { api } = await setup();
    for (let i = 0; i < 20; i++) await api.draftJob(NOTES);
    const error = await failure(api.draftJob(NOTES));
    expect(error).toMatchObject({ status: 429, code: "ai_limit_reached" });
    expect(error.message).toContain("01 December 2026");
    expect(error.retryAfter).toBeGreaterThan(0);
  });
});

describe("mock search with job_id", () => {
  it("passes the job's skills, years, place and pay as defaults, and ranks against them", async () => {
    const { api } = await setup();
    const none = await api.searchCandidates({});
    const job = await api.createJob({ title: "Bookkeeper", description: "x", skills: [{ name: "excel", min_years: 0 }] });
    const matched = await api.searchCandidates({ job_id: job.id });
    expect(matched.items.length).toBeGreaterThan(0);
    expect(matched.items.length).toBeLessThan(none.items.length);
    for (const row of matched.items) expect(row.match.matched_skills).toEqual(["excel"]);
    // The same as asking for the skill by hand.
    expect(matched.items.map((r) => r.candidate_id)).toEqual((await api.searchCandidates({ skills: ["excel"] })).items.map((r) => r.candidate_id));
  });

  it("anything asked for explicitly overrides the job", async () => {
    const { api } = await setup();
    const job = await api.createJob({ title: "Bookkeeper", description: "x", skills: [{ name: "excel", min_years: 0 }] });
    const viaJob = await api.searchCandidates({ job_id: job.id, skills: ["python"] });
    const byHand = await api.searchCandidates({ skills: ["python"] });
    expect(viaJob.items.map((r) => r.candidate_id)).toEqual(byHand.items.map((r) => r.candidate_id));
  });

  it("an unknown job, or another employer's, is 404; no job works as before", async () => {
    const { api } = await setup();
    expect((await failure(api.searchCandidates({ job_id: "00000000-0000-4000-9000-000000000000" }))).status).toBe(404);
    expect((await api.searchCandidates({})).items.length).toBeGreaterThan(5);
  });

  it("sends job_id in the query", async () => {
    const calls: string[] = [];
    const api = createApi(async (input) => {
      calls.push(input);
      return new Response(JSON.stringify({ items: [], next_cursor: null }), { status: 200 });
    });
    await api.searchCandidates({ job_id: "abc", skills: ["excel"] });
    expect(calls[0]).toContain("job_id=abc");
    expect(calls[0]).toContain("skills=excel");
  });
});
