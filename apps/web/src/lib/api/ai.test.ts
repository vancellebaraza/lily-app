import { describe, expect, it } from "vitest";
import { ApiError, createApi } from "./client";
import { aiDemoControl, createMemoryStore, createMockFetch, DEMO_PASSWORD } from "./mock";
import type { AiDemo } from "./mock";
import type { SeekerProfile } from "./types";

const SEEKER = "00000000-0000-4000-8000-000000000001";

const PROFILE: SeekerProfile = {
  headline: "Shop assistant",
  summary: "Five years in retail. Good with customers.",
  location: "Nairobi",
  expected_salary: null,
  availability: "now",
  skills: [{ name: "customer service", years: 5 }],
  experience: [
    { company: "Naivas", title: "Cashier", start: "2021-03-01", end: null, description: "Served customers at the till. Counted cash each evening." },
    { company: "Quickmart", title: "Stock clerk", start: "2019-01-01", end: "2021-02-01", description: "" },
  ],
  education: [{ school: "Kenya Institute of Business", qualification: "Certificate in Sales", start: "2017-09-01", end: "2018-12-01" }],
  completeness: 80,
  cv: { filename: "cv.pdf", size: 1000, uploaded_at: "2026-11-01T08:00:00.000Z" },
};

let demo: AiDemo;
async function setup(opts: { cv?: boolean; clock?: { t: number } } = {}) {
  const store = createMemoryStore();
  const clock = opts.clock ?? { t: Date.UTC(2026, 10, 8, 9, 0, 0) };
  demo = aiDemoControl(store);
  const api = createApi(createMockFetch(store, () => clock.t, { aiDelay: 0 }));
  await api.login({ email: "seeker@lily.test", password: DEMO_PASSWORD });
  if (opts.cv !== false) store.saveProfiles({ [SEEKER]: PROFILE });
  return { api, store, clock };
}
const failure = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error as ApiError;
  }
  throw new Error("expected a failure");
};

describe("mock AI: consent", () => {
  it("starts not agreed, with the wording and its version", async () => {
    const { api } = await setup();
    const c = await api.getAiConsent();
    expect(c).toMatchObject({ consented: false, summaries_consented: false, consented_at: null, version: null, available: true });
    expect(c.current_version).toBe("2026-11-v2");
    expect(c.text.length).toBeGreaterThan(50);
  });

  it("every AI call is 403 until they agree, then works, and agreeing again keeps the first time", async () => {
    const { api, clock } = await setup();
    expect((await failure(api.reviewCv())).code).toBe("ai_consent_required");
    expect((await failure(api.rewriteCv())).status).toBe(403);
    const first = await api.giveAiConsent();
    expect(first).toMatchObject({ consented: true, summaries_consented: true, version: "2026-11-v2" });
    clock.t += 60_000;
    expect((await api.giveAiConsent()).consented_at).toBe(first.consented_at);
    expect((await api.reviewCv()).suggestions.length).toBeGreaterThan(0);
  });

  it("other roles get 403", async () => {
    const store = createMemoryStore();
    const api = createApi(createMockFetch(store, Date.now, { aiDelay: 0 }));
    await api.login({ email: "employer@lily.test", password: DEMO_PASSWORD });
    expect((await failure(api.getAiConsent())).status).toBe(403);
  });
});

describe("mock AI: review, rewrite, create", () => {
  it("review gives 1 to 12 suggestions, most important first, with usage", async () => {
    const { api } = await setup();
    await api.giveAiConsent();
    const review = await api.reviewCv();
    expect(review.suggestions.length).toBeGreaterThanOrEqual(1);
    expect(review.suggestions.length).toBeLessThanOrEqual(12);
    const rank = { high: 0, medium: 1, low: 2 };
    const ranks = review.suggestions.map((s) => rank[s.priority]);
    expect(ranks).toEqual([...ranks].sort());
    expect(review.suggestions[0]).toEqual(expect.objectContaining({ area: expect.any(String), problem: expect.any(String), suggested_fix: expect.any(String) }));
    expect(review.usage).toEqual({ used_this_month: 1, limit_per_month: 10, remaining: 9 });
  });

  it("review and rewrite need an uploaded CV (404), and a scan is a plain 422", async () => {
    const { api, store } = await setup({ cv: false });
    await api.giveAiConsent();
    expect((await failure(api.reviewCv())).status).toBe(404);
    store.saveProfiles({ [SEEKER]: { ...PROFILE, cv: { ...PROFILE.cv!, filename: "scan-001.pdf" } } });
    expect((await failure(api.rewriteCv())).status).toBe(422);
  });

  it("rewrite uses the profile's facts, puts [add detail] where it has none, and always carries the account contact", async () => {
    const { api } = await setup();
    await api.giveAiConsent();
    const cv = await api.rewriteCv();
    expect(cv.contact).toEqual({ email: "seeker@lily.test", phone: expect.stringMatching(/^254/) });
    expect(cv.experience[0]).toMatchObject({ title: "Cashier", company: "Naivas" });
    expect(cv.experience[1].bullets).toEqual(["[add detail]"]);
    expect(cv.skills).toEqual(["customer service"]);
    expect(cv.usage.limit_per_month).toBe(5);
  });

  it("create copies the typed name, builds jobs from the history and marks what it was not told", async () => {
    const { api } = await setup({ cv: false });
    await api.giveAiConsent();
    const cv = await api.createCv({ name: "Wanjiru Kamau", history: "Cashier at Naivas, 2021 to 2024, served customers\nTailor", education: "KCSE, Moi Girls, 2016", skills: ["sewing", "cash handling"] });
    expect(cv.name).toBe("Wanjiru Kamau");
    expect(cv.experience[0]).toMatchObject({ title: "Cashier", company: "Naivas", dates: "2021 to 2024" });
    expect(cv.experience[1]).toMatchObject({ title: "Tailor", company: "[add detail]", dates: "[add detail]", bullets: ["[add detail]"] });
    expect(cv.skills).toEqual(["sewing", "cash handling"]);
  });

  it("create refuses bad input with field messages", async () => {
    const { api } = await setup({ cv: false });
    await api.giveAiConsent();
    const error = await failure(api.createCv({ name: "", history: "", skills: [] }));
    expect(error.status).toBe(422);
    expect(Object.keys(error.fields)).toEqual(expect.arrayContaining(["name", "history"]));
  });
});

describe("mock AI: limits and failures", () => {
  it("the allowance runs out with a 429, the date it returns, and a Retry-After; successes only are counted", async () => {
    const { api } = await setup();
    await api.giveAiConsent();
    for (let i = 0; i < 5; i += 1) await api.rewriteCv();
    const error = await failure(api.rewriteCv());
    expect(error).toMatchObject({ status: 429, code: "ai_limit_reached" });
    expect(error.message).toBe("You have used all 5 of your CV rewrites for this month. Your allowance starts again on 01 December 2026.");
    expect(error.retryAfter).toBeGreaterThan(0);
    // A different feature still has its own allowance.
    expect((await api.reviewCv()).usage.used_this_month).toBe(1);
  });

  it("starts again next month", async () => {
    const { api, clock } = await setup();
    await api.giveAiConsent();
    for (let i = 0; i < 5; i += 1) await api.rewriteCv();
    clock.t = Date.UTC(2026, 11, 1, 0, 0, 1);
    expect((await api.rewriteCv()).usage.used_this_month).toBe(1);
  });

  it("one at a time: a second request while one runs is 429 ai_busy", async () => {
    const store = createMemoryStore();
    const api = createApi(createMockFetch(store, Date.now, { aiDelay: 30 }));
    await api.login({ email: "seeker@lily.test", password: DEMO_PASSWORD });
    store.saveProfiles({ [SEEKER]: PROFILE });
    await api.giveAiConsent();
    const slow = api.reviewCv();
    const error = await failure(api.rewriteCv());
    expect(error).toMatchObject({ status: 429, code: "ai_busy" });
    await slow;
    expect((await api.rewriteCv()).name).toBeTruthy();
  });

  it.each([
    ["disabled", 503, "ai_disabled"],
    ["budget", 503, "ai_budget_reached"],
    ["unavailable", 503, "ai_unavailable"],
    ["error", 502, "ai_error"],
    ["bad_output", 502, "ai_bad_output"],
    ["limit", 429, "ai_limit_reached"],
    ["busy", 429, "ai_busy"],
    ["consent", 403, "ai_consent_required"],
  ])("the demo switch %s gives %i %s, and it is never counted", async (mode, status, code) => {
    const { api } = await setup();
    await api.giveAiConsent();
    await demo.set(mode);
    expect(await failure(api.rewriteCv())).toMatchObject({ status, code });
    await demo.set("");
    expect((await api.rewriteCv()).usage.used_this_month).toBe(1);
  });

  it("the switched-off and budget demo modes also say the helper is not available", async () => {
    const { api } = await setup();
    await demo.set("disabled");
    expect((await api.getAiConsent()).available).toBe(false);
    await demo.set("");
    expect((await api.getAiConsent()).available).toBe(true);
  });

  it("a phrase in the create form forces a failure", async () => {
    const { api } = await setup({ cv: false });
    await api.giveAiConsent();
    expect((await failure(api.createCv({ name: "A", history: "Cashier [demo:error]", skills: [] }))).status).toBe(502);
    expect((await failure(api.createCv({ name: "A", history: "Cashier [demo:limit]", skills: [] }))).status).toBe(429);
    expect((await failure(api.createCv({ name: "A", history: "Cashier [demo:disabled]", skills: [] }))).status).toBe(503);
  });
});

describe("mock profile save: no contact details in free text", () => {
  it("refuses a phone number, email, link or handle with the contract's message and the field", async () => {
    const { api } = await setup();
    const base = { ...PROFILE } as Partial<SeekerProfile>;
    delete base.completeness;
    delete base.cv;
    const input = base as Omit<SeekerProfile, "completeness" | "cv">;
    const phone = await failure(api.saveSeekerProfile({ ...input, experience: [{ ...input.experience[0], description: "Call me on 0712 345 678" }] }));
    expect(phone.status).toBe(422);
    expect(phone.fields["experience.0.description"]).toMatch(/phone number/);
    expect(phone.message).toMatch(/Employers get your contact details from Apptitude/);
    expect((await failure(api.saveSeekerProfile({ ...input, summary: "Write to jane@example.com" }))).fields.summary).toMatch(/email address/);
    expect((await failure(api.saveSeekerProfile({ ...input, summary: "See https://example.com" }))).fields.summary).toMatch(/link/);
    expect((await failure(api.saveSeekerProfile({ ...input, headline: "ig: janedoe" }))).fields.headline).toMatch(/social media handle/);
    expect((await api.saveSeekerProfile(input)).summary).toBe(PROFILE.summary);
  });
});
