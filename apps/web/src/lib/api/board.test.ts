import { describe, expect, it } from "vitest";
import { ApiError, createApi } from "./client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "./mock";
import type { JobInput } from "./types";

/** One shared store, one clock, and a way to be a different person on it (each login starts a new session). */
function world() {
  const store = createMemoryStore();
  const clock = { t: Date.UTC(2026, 10, 8, 9, 0, 0) };
  const send = createMockFetch(store, () => clock.t, { aiDelay: 0 });
  const as = async (email: string) => {
    const api = createApi(send);
    await api.login({ email, password: DEMO_PASSWORD });
    return api;
  };
  return { store, clock, send, as, anonymous: () => createApi(send) };
}

const failure = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error as ApiError;
  }
  throw new Error("expected a failure");
};

const JOB: JobInput = { title: "Shop supervisor", description: "Run the shop and count the cash.", location: "Nairobi", min_experience_years: 2, salary_max: 60000, skills: [{ name: "Cash Handling", min_years: 1 }] };

async function publish(employer: ReturnType<typeof createApi>, over: Partial<JobInput> = {}) {
  const job = await employer.createJob({ ...JOB, ...over });
  return employer.publishJob(job.id);
}

describe("the public job board (GET /jobs, GET /jobs/{id})", () => {
  it("needs no login, shows the made-up open jobs newest first, and gives the contract's fields only", async () => {
    const { anonymous } = world();
    const page = await anonymous().browseJobs({});
    expect(page.items.length).toBeGreaterThanOrEqual(5);
    expect(page.items.map((j) => j.created_at)).toEqual([...page.items.map((j) => j.created_at)].sort().reverse());
    expect(Object.keys(page.items[0]).sort()).toEqual(["company_name", "created_at", "id", "location", "min_experience_years", "salary_max", "skills", "title"]);
    const one = await anonymous().getPublicJob(page.items[0].id);
    expect(Object.keys(one).sort()).toEqual(["company_name", "created_at", "description", "id", "location", "min_experience_years", "salary_max", "skills", "title"]);
  });

  describe("filters", () => {
    it("q: every word must match the title, ignoring word endings and case", async () => {
      const { anonymous } = world();
      const api = anonymous();
      expect((await api.browseJobs({ q: "delivery riders" })).items.map((j) => j.title)).toEqual(["Delivery rider"]);
      expect((await api.browseJobs({ q: "ACCOUNTANT" })).items.map((j) => j.title)).toEqual(["Junior accountant"]);
      expect((await api.browseJobs({ q: "junior shop" })).items).toEqual([]);
      expect((await api.browseJobs({ q: "teacher" })).items.map((j) => j.title)).toEqual(["Primary school teacher"]);
    });

    it("location: contains, any case", async () => {
      const { anonymous } = world();
      expect((await anonymous().browseJobs({ location: "mOmBa" })).items.map((j) => j.title)).toEqual(["Delivery rider"]);
      expect((await anonymous().browseJobs({ location: "nai" })).items.map((j) => j.title).sort()).toEqual(["Junior accountant", "Shop assistant"]);
    });

    it("skill: one whole skill name, any case. A part of a name does not match", async () => {
      const { anonymous } = world();
      expect((await anonymous().browseJobs({ skill: "EXCEL" })).items.map((j) => j.title)).toEqual(["Junior accountant"]);
      expect((await anonymous().browseJobs({ skill: "customer service" })).items.map((j) => j.title).sort()).toEqual(["Front desk receptionist", "Shop assistant"]);
      expect((await anonymous().browseJobs({ skill: "customer" })).items).toEqual([]);
    });

    it("the filters combine with AND", async () => {
      const { anonymous } = world();
      expect((await anonymous().browseJobs({ skill: "customer service", location: "nairobi" })).items.map((j) => j.title)).toEqual(["Shop assistant"]);
      expect((await anonymous().browseJobs({ skill: "customer service", location: "mombasa" })).items).toEqual([]);
      expect((await anonymous().browseJobs({ q: "assistant", skill: "excel" })).items).toEqual([]);
    });

    it("refuses a q over 100 characters and a limit outside 1 to 100 with 422 and the field", async () => {
      const { anonymous } = world();
      const long = await failure(anonymous().browseJobs({ q: "a".repeat(101) }));
      expect(long).toMatchObject({ status: 422, code: "validation_error", fields: { q: expect.any(String) } });
      const limit = await failure(anonymous().browseJobs({}, null, 101));
      expect(limit).toMatchObject({ status: 422, fields: { limit: expect.any(String) } });
    });
  });

  it("pages with a cursor, 20 at a time, and the pages do not repeat or skip a job", async () => {
    const { as, clock, anonymous } = world();
    const employer = await as("employer@lily.test");
    for (let n = 0; n < 17; n++) {
      clock.t += 1000;
      await publish(employer, { title: `Cashier ${n}` });
    }
    const first = await anonymous().browseJobs({});
    expect(first.items).toHaveLength(20);
    expect(first.next_cursor).not.toBeNull();
    const second = await anonymous().browseJobs({}, first.next_cursor);
    expect(second.items).toHaveLength(3);
    expect(second.next_cursor).toBeNull();
    const ids = [...first.items, ...second.items].map((j) => j.id);
    expect(new Set(ids).size).toBe(23);
    expect(first.items[0].title).toBe("Cashier 16");
  });

  it("answers 404 for an unknown id, and 429 with Retry-After after 60 requests in a minute", async () => {
    const { anonymous, clock } = world();
    expect(await failure(anonymous().getPublicJob("00000000-0000-4000-8000-00000000dead"))).toMatchObject({ status: 404, code: "not_found" });
    for (let n = 0; n < 59; n++) await anonymous().browseJobs({});
    const limited = await failure(anonymous().browseJobs({}));
    expect(limited).toMatchObject({ status: 429, code: "rate_limited" });
    expect(limited.retryAfter).toBeGreaterThan(0);
    clock.t += 61_000;
    expect((await anonymous().browseJobs({})).items.length).toBeGreaterThan(0);
  });
});

describe("POST /jobs/{id}/apply: every answer", () => {
  it("201 with the application, then the same job again is 409 conflict", async () => {
    const { as } = world();
    const seeker = await as("seeker@lily.test");
    const [target] = (await seeker.browseJobs({})).items;
    const made = await seeker.applyToJob(target.id);
    expect(made).toMatchObject({ job_id: target.id, status: "submitted" });
    expect(Object.keys(made).sort()).toEqual(["created_at", "id", "job_id", "status"]);
    expect(await failure(seeker.applyToJob(target.id))).toMatchObject({ status: 409, code: "conflict" });
    // The second try changed nothing.
    expect((await seeker.listMyApplications()).items).toHaveLength(1);
  });

  it("404 for a draft, a closed job and an unknown job (they look the same)", async () => {
    const { as } = world();
    const employer = await as("employer@lily.test");
    const draft = await employer.createJob(JOB);
    const closed = await employer.closeJob((await publish(employer, { title: "Gone soon" })).id);
    const seeker = await as("seeker@lily.test");
    for (const id of [draft.id, closed.id, "00000000-0000-4000-8000-00000000dead"]) {
      expect(await failure(seeker.applyToJob(id))).toMatchObject({ status: 404, code: "not_found" });
    }
  });

  it("403 for an employer and an admin, 401 when signed out, 403 without the CSRF header", async () => {
    const { as, anonymous, send } = world();
    const [target] = (await anonymous().browseJobs({})).items;
    expect(await failure((await as("employer@lily.test")).applyToJob(target.id))).toMatchObject({ status: 403, code: "forbidden" });
    expect(await failure((await as("admin@lily.test")).applyToJob(target.id))).toMatchObject({ status: 403, code: "forbidden" });
    await as("seeker@lily.test");
    // A raw POST with the session but no CSRF token.
    const raw = await send(`/api/jobs/${target.id}/apply`, { method: "POST", headers: {} });
    expect(raw.status).toBe(403);
    const signedOut = createMockFetch(createMemoryStore());
    expect((await signedOut(`/api/jobs/${target.id}/apply`, { method: "POST" })).status).toBe(401);
  });

  it("a pending employer's jobs are not on the board (the contract: employer still approved)", async () => {
    const { as, anonymous } = world();
    const employer = await as("employer@lily.test");
    const job = await publish(employer, { title: "Quiet job" });
    expect((await anonymous().browseJobs({ q: "quiet" })).items).toHaveLength(1);
    // The admin turns the employer down.
    const admin = await as("admin@lily.test");
    await admin.rejectEmployer("00000000-0000-4000-8000-000000000002", "Test");
    expect((await anonymous().browseJobs({ q: "quiet" })).items).toHaveLength(0);
    expect(await failure(anonymous().getPublicJob(job.id))).toMatchObject({ status: 404 });
  });
});

describe("GET /seekers/me/applications", () => {
  it("is the seeker's own, newest first, with job, company and job_status, and pages with a cursor", async () => {
    const { as, clock } = world();
    const seeker = await as("seeker@lily.test");
    const jobs = (await seeker.browseJobs({})).items;
    for (const job of jobs.slice(0, 3)) {
      clock.t += 60_000;
      await seeker.applyToJob(job.id);
    }
    const list = await seeker.listMyApplications();
    expect(list.items.map((a) => a.job_id)).toEqual([jobs[2].id, jobs[1].id, jobs[0].id]);
    expect(list.items[0]).toMatchObject({ job_title: jobs[2].title, company_name: jobs[2].company_name, job_status: "open", status: "submitted" });
    expect(list.next_cursor).toBeNull();
    const all = await seeker.listAllMyApplications();
    expect(all.items).toHaveLength(3);
    expect(all.capped).toBe(false);
  });

  it("never shows another seeker's applications, and is for seekers only", async () => {
    const { as, send } = world();
    const seeker = await as("seeker@lily.test");
    const [target] = (await seeker.browseJobs({})).items;
    await seeker.applyToJob(target.id);
    // A second seeker signs up on the same store.
    const other = createApi(send);
    await other.signup({ email: "new@seekers.lily.test", password: "lily-demo-1234", full_name: "New Seeker", phone: "254711000099", role: "seeker" });
    expect((await other.listMyApplications()).items).toEqual([]);
    expect(await failure((await as("employer@lily.test")).listMyApplications())).toMatchObject({ status: 403 });
  });
});

describe("the shared mock flow: employer and seeker on one store", () => {
  it("a job the employer publishes appears for the seeker, applying raises the employer's applicant count, and closing it shows as closed", async () => {
    const { as } = world();

    // 1. The employer writes a job. A draft is invisible to seekers.
    const employer = await as("employer@lily.test");
    const draft = await employer.createJob({ ...JOB, title: "Warehouse clerk" });
    let seeker = await as("seeker@lily.test");
    expect((await seeker.browseJobs({ q: "warehouse" })).items).toEqual([]);

    // 2. They publish it. It shows, with the company name from their profile.
    const employer2 = await as("employer@lily.test");
    await employer2.saveCompanyProfile({ company_name: "Otieno Traders", industry: "", size: "", location: "", website: "", description: "" });
    await employer2.publishJob(draft.id);
    seeker = await as("seeker@lily.test");
    const found = await seeker.browseJobs({ q: "warehouse" });
    expect(found.items).toHaveLength(1);
    expect(found.items[0]).toMatchObject({ id: draft.id, title: "Warehouse clerk", company_name: "Otieno Traders", salary_max: 60000 });
    expect((await seeker.getPublicJob(draft.id)).description).toBe("Run the shop and count the cash.");

    // 3. The seeker applies. The employer's count goes from 0 to 1.
    expect((await (await as("employer@lily.test")).getJob(draft.id)).applicant_count).toBe(0);
    seeker = await as("seeker@lily.test");
    await seeker.applyToJob(draft.id);
    const employer3 = await as("employer@lily.test");
    expect((await employer3.getJob(draft.id)).applicant_count).toBe(1);
    expect((await employer3.listJobs()).items.find((j) => j.id === draft.id)?.applicant_count).toBe(1);

    // 4. The employer closes it. The seeker no longer sees it on the board or as an open job, but the
    //    application stays, marked closed.
    await employer3.closeJob(draft.id);
    seeker = await as("seeker@lily.test");
    expect((await seeker.browseJobs({ q: "warehouse" })).items).toEqual([]);
    expect(await failure(seeker.getPublicJob(draft.id))).toMatchObject({ status: 404 });
    expect(await failure(seeker.applyToJob(draft.id))).toMatchObject({ status: 404 });
    const mine = await seeker.listMyApplications();
    expect(mine.items[0]).toMatchObject({ job_id: draft.id, job_title: "Warehouse clerk", job_status: "closed", status: "submitted" });
    // Closing did not change the count.
    expect((await (await as("employer@lily.test")).getJob(draft.id)).applicant_count).toBe(1);
  });

  it("two seekers applying to one job each add one to the count", async () => {
    const { as, send } = world();
    const employer = await as("employer@lily.test");
    const job = await publish(employer);
    await (await as("seeker@lily.test")).applyToJob(job.id);
    // Apply as a second account: sign one up on the same store.
    const second = createApi(send);
    await second.signup({ email: "second@seekers.lily.test", password: "lily-demo-1234", full_name: "Second Seeker", phone: "254711000098", role: "seeker" });
    await second.applyToJob(job.id);
    expect((await (await as("employer@lily.test")).getJob(job.id)).applicant_count).toBe(2);
  });
});
