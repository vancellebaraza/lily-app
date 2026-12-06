import { describe, expect, it } from "vitest";
import { ApiError, createApi } from "./client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "./mock";

/** A client on a fake server whose clock the test moves by hand. */
async function as(email = "employer@lily.test", store = createMemoryStore()) {
  const clock = { t: Date.UTC(2026, 10, 8, 9, 0, 0) };
  const api = createApi(createMockFetch(store, () => clock.t));
  await api.login({ email, password: DEMO_PASSWORD });
  return { api, store, clock };
}

const first = async (api: Awaited<ReturnType<typeof as>>["api"]) => (await api.searchCandidates({})).items[0];
const code = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error as ApiError;
  }
  throw new Error("expected a failure");
};

describe("mock search", () => {
  it("ranks by score, best first, and never carries contact details", async () => {
    const { api } = await as();
    const page = await api.searchCandidates({ skills: ["python", "sql"], min_experience_years: 3 });
    const scores = page.items.map((r) => r.match.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(page.items[0].match.matched_skills.length).toBeGreaterThan(0);
    const text = JSON.stringify(page);
    expect(text).not.toMatch(/@mail\.lily\.test|2547111001/);
    expect(Object.keys(page.items[0])).not.toContain("email");
  });

  it("hard-filters by location, availability, salary and skills", async () => {
    const { api } = await as();
    const mombasa = await api.searchCandidates({ location: "mombasa" });
    expect(mombasa.items.every((r) => r.location === "Mombasa")).toBe(true);
    const now = await api.searchCandidates({ availability: "now" });
    expect(now.items.every((r) => r.availability === "now")).toBe(true);
    const cheap = await api.searchCandidates({ max_salary: 45000 });
    expect(cheap.items.every((r) => r.expected_salary === null || r.expected_salary <= 45000)).toBe(true);
    const python = await api.searchCandidates({ skills: ["python"] });
    expect(python.items.length).toBeGreaterThan(0);
    expect(python.items.every((r) => r.skills.some((s) => s.name === "python"))).toBe(true);
  });

  it("pages with an opaque cursor", async () => {
    const { api, store } = await as();
    const csrf = (await api.me()).csrf_token;
    const get = async (query: string) =>
      (await createMockFetch(store)(`/api/search/candidates?${query}`, { method: "GET", headers: { "X-CSRF-Token": csrf } })).json();
    const one = await get("limit=5");
    expect(one.items).toHaveLength(5);
    expect(one.next_cursor).not.toBeNull();
    const two = await get(`limit=5&cursor=${one.next_cursor}`);
    expect(two.items[0].candidate_id).not.toBe(one.items[0].candidate_id);
    const ids = [...one.items, ...two.items].map((r: { candidate_id: string }) => r.candidate_id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("is for approved employers only", async () => {
    const seeker = await as("seeker@lily.test");
    expect((await code(seeker.api.searchCandidates({}))).status).toBe(403);
  });

  it("refuses unknown filters and bad numbers with 422", async () => {
    const { store } = await as();
    const api = createApi(createMockFetch(store));
    await api.login({ email: "employer@lily.test", password: DEMO_PASSWORD });
    const error = await code(api.searchCandidates({ min_experience_years: 99 }));
    expect(error.status).toBe(422);
    expect(error.fields.min_experience_years).toBeTruthy();
  });
});

describe("mock candidate", () => {
  it("shows the profile without contact details until unlocked", async () => {
    const { api } = await as();
    const row = await first(api);
    const candidate = await api.getCandidate(row.candidate_id);
    expect(candidate.unlocked).toBe(false);
    expect(JSON.stringify(candidate)).not.toMatch(/@mail\.lily\.test|"phone"|"email"/);
    const error = await code(api.getCandidateContact(row.candidate_id));
    expect(error.status).toBe(403);
    expect(error.code).toBe("not_unlocked");
  });

  it("answers 404 for a candidate that does not exist", async () => {
    const { api } = await as();
    expect((await code(api.getCandidate("00000000-0000-4000-8000-0000000fffff"))).status).toBe(404);
  });
});

describe("mock unlock payments", () => {
  it("quotes the price", async () => {
    const { api } = await as();
    expect((await api.getUnlockPrice()).amount_kes).toBeGreaterThan(0);
  });

  it("succeeds after about three seconds and then shows the contact", async () => {
    const { api, clock } = await as();
    const row = await first(api);
    const started = await api.startUnlock(row.candidate_id, "0712345671");
    expect(started.resumed).toBe(false);
    expect(started.status).toBe("pending");
    expect((await api.paymentStatus(started.payment_id)).status).toBe("pending");
    clock.t += 3500;
    const done = await api.paymentStatus(started.payment_id);
    expect(done.status).toBe("succeeded");
    expect(done.unlocked).toBe(true);
    expect((await api.getCandidate(row.candidate_id)).unlocked).toBe(true);
    const contact = await api.getCandidateContact(row.candidate_id);
    expect(contact.email).toContain("@");
    expect(contact.phone).toMatch(/^254/);
  });

  it("resumes a running payment with 200", async () => {
    const { api } = await as();
    const row = await first(api);
    const a = await api.startUnlock(row.candidate_id, "0712345671");
    const b = await api.startUnlock(row.candidate_id, "0722222222");
    expect(b.resumed).toBe(true);
    expect(b.payment_id).toBe(a.payment_id);
  });

  it("answers 409 once unlocked", async () => {
    const { api, clock } = await as();
    const row = await first(api);
    await api.startUnlock(row.candidate_id, "0712345671");
    clock.t += 4000;
    const error = await code(api.startUnlock(row.candidate_id, "0712345671"));
    expect(error.status).toBe(409);
    expect((await api.getCandidate(row.candidate_id)).unlocked).toBe(true);
  });

  it("fails with a reason when the phone ends in 0, and can be tried again", async () => {
    const { api, clock } = await as();
    const row = await first(api);
    const started = await api.startUnlock(row.candidate_id, "0712345670");
    clock.t += 3500;
    const status = await api.paymentStatus(started.payment_id);
    expect(status.status).toBe("failed");
    expect(status.failure_code).toBe("user_cancelled");
    expect(status.unlocked).toBe(false);
    const again = await api.startUnlock(row.candidate_id, "0712345671");
    expect(again.resumed).toBe(false);
    expect(again.payment_id).not.toBe(started.payment_id);
  });

  it("goes to needs_review when the phone ends in 9, and a second payment is a 409 that is not unlocked", async () => {
    const { api, clock } = await as();
    const row = await first(api);
    const started = await api.startUnlock(row.candidate_id, "0712345679");
    clock.t += 3500;
    const status = await api.paymentStatus(started.payment_id);
    expect(status.status).toBe("needs_review");
    expect(status.unlocked).toBe(false);
    const error = await code(api.startUnlock(row.candidate_id, "0712345671"));
    expect(error.status).toBe(409);
    expect((await api.getCandidate(row.candidate_id)).unlocked).toBe(false);
    expect((await code(api.getCandidateContact(row.candidate_id))).code).toBe("not_unlocked");
  });

  it("answers 502 when the phone ends in 8", async () => {
    const { api } = await as();
    const row = await first(api);
    const error = await code(api.startUnlock(row.candidate_id, "0712345678"));
    expect(error.status).toBe(502);
    expect(error.code).toBe("provider_unavailable");
  });

  it("a slow success (phone ends in 5) still unlocks when looked at later", async () => {
    const { api, clock } = await as();
    const row = await first(api);
    const started = await api.startUnlock(row.candidate_id, "0712345675");
    clock.t += 60_000;
    expect((await api.paymentStatus(started.payment_id)).status).toBe("pending");
    expect((await api.getCandidate(row.candidate_id)).unlocked).toBe(false);
    clock.t += 100_000;
    // Nobody asked for the payment status: opening the candidate is enough.
    expect((await api.getCandidate(row.candidate_id)).unlocked).toBe(true);
  });

  it("limits new payments, with a Retry-After", async () => {
    const { api } = await as();
    const rows = (await api.searchCandidates({})).items;
    for (const row of rows.slice(0, 3)) await api.startUnlock(row.candidate_id, "0712345671");
    const error = await code(api.startUnlock(rows[3].candidate_id, "0712345671"));
    expect(error.status).toBe(429);
    expect(error.retryAfter).toBeGreaterThan(0);
  });

  it("rejects a bad phone with 422 and one employer cannot read another's payment", async () => {
    const { api, store } = await as();
    const row = await first(api);
    const bad = await code(api.startUnlock(row.candidate_id, "12345"));
    expect(bad.status).toBe(422);
    expect(bad.fields.phone).toBeTruthy();
    const started = await api.startUnlock(row.candidate_id, "0712345671");
    const other = createApi(createMockFetch(store));
    await other.login({ email: "admin@lily.test", password: DEMO_PASSWORD });
    expect((await code(other.paymentStatus(started.payment_id))).status).toBe(403);
  });
});
