import { describe, expect, it } from "vitest";
import { ApiError, createApi } from "./client";
import { aiDemoControl, createMemoryStore, createMockFetch, DEMO_PASSWORD } from "./mock";

/** One shared pretend server and clock. Each `as` signs in as someone (a login replaces the session). */
function world() {
  const store = createMemoryStore();
  const clock = { t: Date.UTC(2026, 10, 8, 9, 0, 0) };
  const send = createMockFetch(store, () => clock.t, { aiDelay: 0 });
  const as = async (email: string) => {
    const api = createApi(send);
    await api.login({ email, password: DEMO_PASSWORD });
    return api;
  };
  return { store, clock, send, as, demo: aiDemoControl(store) };
}

const failure = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error as ApiError;
  }
  throw new Error("expected a failure");
};

/** An employer unlocks the first candidate with this phone; time passes so the pretend provider answers. */
async function unlock(w: ReturnType<typeof world>, phone: string) {
  const employer = await w.as("employer@lily.test");
  const row = (await employer.searchCandidates({})).items[0];
  const started = await employer.startUnlock(row.candidate_id, phone);
  w.clock.t += 4000;
  await employer.paymentStatus(started.payment_id);
  return { started, row };
}

describe("admin payments (GET /admin/payments)", () => {
  it("lists every payment newest first, with the contract's fields and a masked phone", async () => {
    const w = world();
    const admin = await w.as("admin@lily.test");
    const page = await admin.listAdminPayments(null);
    expect(page.items.length).toBeGreaterThanOrEqual(7);
    const dates = page.items.map((p) => p.created_at);
    expect(dates).toEqual([...dates].sort().reverse());
    expect(Object.keys(page.items[0]).sort()).toEqual([
      "amount_kes", "created_at", "employer_id", "employer_name", "expires_at", "failure_reason", "id", "last_queried_at", "mpesa_receipt",
      "paid_at", "phone", "reported_amount_kes", "reported_receipt", "review_reason", "status", "target_id", "target_type",
    ]);
    expect(page.items.every((p) => /^\*{9}\d{3}$/.test(p.phone))).toBe(true);
  });

  it("filters by status, and a bad status is 422", async () => {
    const w = world();
    const admin = await w.as("admin@lily.test");
    for (const status of ["paid", "failed", "expired", "needs_review"] as const) {
      const page = await admin.listAdminPayments(status);
      expect(page.items.length).toBeGreaterThan(0);
      expect(page.items.every((p) => p.status === status)).toBe(true);
    }
    expect((await admin.listAdminPayments("pending")).items).toEqual([]);
    const response = await w.send("/api/admin/payments?status=bogus");
    expect(response.status).toBe(422);
  });

  it("pages with an opaque cursor and validates the limit", async () => {
    const w = world();
    const admin = await w.as("admin@lily.test");
    const first = await admin.listAdminPayments(null, null, 3);
    expect(first.items).toHaveLength(3);
    expect(first.next_cursor).not.toBeNull();
    const second = await admin.listAdminPayments(null, first.next_cursor, 3);
    expect(second.items[0].id).not.toBe(first.items[0].id);
    expect((await w.send("/api/admin/payments?limit=0")).status).toBe(422);
  });

  it("a held payment says why and what the provider reported against what we expected; mpesa_receipt stays empty", async () => {
    const w = world();
    const admin = await w.as("admin@lily.test");
    const held = (await admin.listAdminPayments("needs_review")).items;
    expect(held.length).toBeGreaterThan(0);
    for (const p of held) {
      expect(["amount_mismatch", "missing_receipt", "invalid_receipt", "receipt_reused"]).toContain(p.review_reason);
      expect(p.mpesa_receipt).toBeNull();
      expect(p.amount_kes).toBeGreaterThan(0);
    }
  });

  it("needs_review_count is the total held, whatever the filter", async () => {
    const w = world();
    const admin = await w.as("admin@lily.test");
    const held = (await admin.listAdminPayments("needs_review")).items.length;
    expect((await admin.listAdminPayments("paid")).needs_review_count).toBe(held);
    expect((await admin.listAdminPayments(null)).needs_review_count).toBe(held);
    expect((await admin.listAdminPayments("expired", null, 1)).needs_review_count).toBe(held);
  });

  it("an unlock an employer makes shows here as paid, with the employer, a masked phone and a receipt", async () => {
    const w = world();
    const { row } = await unlock(w, "0712345671");
    const admin = await w.as("admin@lily.test");
    const paid = (await admin.listAdminPayments("paid")).items.find((p) => p.target_id === row.candidate_id);
    expect(paid).toBeDefined();
    expect(paid?.phone).toBe("*********671");
    expect(paid?.target_type).toBe("unlock");
    expect(paid?.employer_name).not.toBe("");
    expect(paid?.mpesa_receipt).toBeTruthy();
    expect(paid?.paid_at).not.toBeNull();
    // The full number is nowhere in the answer.
    expect(JSON.stringify(await admin.listAdminPayments(null))).not.toContain("0712345671");
    expect(JSON.stringify(await admin.listAdminPayments(null))).not.toContain("254712345671");
  });

  it("a phone ending in 9 goes to the review queue and raises the count, with nothing unlocked", async () => {
    const w = world();
    const before = (await (await w.as("admin@lily.test")).listAdminPayments(null)).needs_review_count;
    const { row } = await unlock(w, "0712345679");
    const admin = await w.as("admin@lily.test");
    const page = await admin.listAdminPayments("needs_review");
    expect(page.needs_review_count).toBe(before + 1);
    const held = page.items.find((p) => p.target_id === row.candidate_id);
    expect(held).toMatchObject({ status: "needs_review", review_reason: "amount_mismatch", amount_kes: 500, reported_amount_kes: 50, mpesa_receipt: null, phone: "*********679" });
    const employer = await w.as("employer@lily.test");
    expect((await employer.getCandidate(row.candidate_id)).unlocked).toBe(false);
  });

  it("a cancelled payment shows as failed with its reason; a pending one shows as pending", async () => {
    const w = world();
    const employer = await w.as("employer@lily.test");
    const rows = (await employer.searchCandidates({})).items;
    await employer.startUnlock(rows[0].candidate_id, "0712345670");
    const waiting = await employer.startUnlock(rows[1].candidate_id, "0712345675");
    w.clock.t += 4000;
    const admin = await w.as("admin@lily.test");
    const failed = (await admin.listAdminPayments("failed")).items.find((p) => p.target_id === rows[0].candidate_id);
    expect(failed?.failure_reason).toBe("user_cancelled");
    const pending = (await admin.listAdminPayments("pending")).items.find((p) => p.target_id === rows[1].candidate_id);
    expect(pending).toBeDefined();
    expect(waiting.status).toBe("pending");
  });

  it("the admin home count of unlocks still counts paid unlocks", async () => {
    const w = world();
    const before = (await (await w.as("admin@lily.test")).countUnlocks()).count;
    await unlock(w, "0712345671");
    expect((await (await w.as("admin@lily.test")).countUnlocks()).count).toBe(before + 1);
  });

  it("is 403 for an employer and a seeker, 401 signed out, and has no route to resolve a payment", async () => {
    const w = world();
    expect((await failure((await w.as("employer@lily.test")).listAdminPayments(null))).status).toBe(403);
    expect((await failure((await w.as("seeker@lily.test")).listAdminPayments(null))).status).toBe(403);
    expect((await failure(createApi(world().send).listAdminPayments(null))).status).toBe(401);
    await w.as("admin@lily.test");
    for (const path of ["/api/admin/payments/pay-6/approve", "/api/admin/payments/pay-6/refund", "/api/admin/payments/pay-6"]) {
      const response = await w.send(path, { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": "x" }, body: "{}" });
      expect(response.status).toBeGreaterThanOrEqual(400);
    }
  });
});

describe("summarise an employer (POST /admin/ai/employers/{id}/summary)", () => {
  const pendingId = async (admin: ReturnType<typeof createApi>) => (await admin.listApprovals("pending")).items[0];

  it("gives a short summary, flags with their source, advisory true and the usage", async () => {
    const w = world();
    const admin = await w.as("admin@lily.test");
    const employer = await pendingId(admin);
    const answer = await admin.summariseEmployer(employer.user_id);
    expect(answer.employer_id).toBe(employer.user_id);
    expect(answer.advisory).toBe(true);
    expect(answer.summary.length).toBeGreaterThan(20);
    expect(answer.summary.length).toBeLessThanOrEqual(600);
    expect(answer.flags.every((f) => ["rule", "ai"].includes(f.source) && f.message.length > 0)).toBe(true);
    expect(answer.usage).toEqual({ used_this_month: 1, limit_per_month: 500, remaining: 499 });
  });

  it("raises the flags the contract lists: a personal email domain, no website, a vague description, a website that does not match", async () => {
    const w = world();
    const admin = await w.as("admin@lily.test");
    const all = (await admin.listApprovals("pending")).items;
    const kinds = new Set<string>();
    for (const employer of all) for (const flag of (await admin.summariseEmployer(employer.user_id)).flags) kinds.add(flag.kind);
    expect(kinds.size).toBeGreaterThan(0);
    const allowed = ["personal_email_domain", "incomplete_profile", "no_company_description", "vague_description", "no_website", "website_mismatch", "unclear_business", "inconsistent_details", "other"];
    expect([...kinds].every((k) => allowed.includes(k))).toBe(true);
  });

  it("never carries the employer's email, phone or website address", async () => {
    const w = world();
    const admin = await w.as("admin@lily.test");
    for (const employer of (await admin.listApprovals("pending")).items) {
      const text = JSON.stringify(await admin.summariseEmployer(employer.user_id));
      expect(text).not.toContain(employer.email);
      expect(text).not.toContain(employer.phone);
      if (employer.company.website) expect(text).not.toContain(employer.company.website);
      expect(text).not.toMatch(/\b254\d{9}\b|@[a-z0-9-]+\./i);
    }
  });

  it("changes no approval: status, reason and decision date are the same before and after, in every list", async () => {
    const w = world();
    const admin = await w.as("admin@lily.test");
    const before = { pending: await admin.listApprovals("pending"), approved: await admin.listApprovals("approved"), rejected: await admin.listApprovals("rejected") };
    for (const employer of before.pending.items) await admin.summariseEmployer(employer.user_id);
    for (const employer of before.approved.items) await admin.summariseEmployer(employer.user_id);
    expect({ pending: await admin.listApprovals("pending"), approved: await admin.listApprovals("approved"), rejected: await admin.listApprovals("rejected") }).toEqual(before);
  });

  it("works for an employer in any approval state, and is 404 for a seeker or an unknown id", async () => {
    const w = world();
    const admin = await w.as("admin@lily.test");
    const approved = (await admin.listApprovals("approved")).items[0];
    if (approved) expect((await admin.summariseEmployer(approved.user_id)).employer_id).toBe(approved.user_id);
    expect((await failure(admin.summariseEmployer("00000000-0000-4000-8000-000000000001"))).status).toBe(404);
    expect((await failure(admin.summariseEmployer("00000000-0000-4000-8000-0000000000ff"))).status).toBe(404);
  });

  it("is 403 for an employer and a seeker, 401 signed out", async () => {
    const w = world();
    const id = (await pendingId(await w.as("admin@lily.test"))).user_id;
    expect((await failure((await w.as("employer@lily.test")).summariseEmployer(id))).status).toBe(403);
    expect((await failure((await w.as("seeker@lily.test")).summariseEmployer(id))).status).toBe(403);
    expect((await failure(createApi(world().send).summariseEmployer(id))).status).toBe(401);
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
      it(`${mode}: ${status} ${code}, and the approval is untouched`, async () => {
        const w = world();
        const admin = await w.as("admin@lily.test");
        const employer = await pendingId(admin);
        await w.demo.set(mode);
        const error = await failure(admin.summariseEmployer(employer.user_id));
        expect([error.status, error.code]).toEqual([status, code]);
        if (status === 429) expect(error.retryAfter).toBeGreaterThan(0);
        expect((await admin.listApprovals("pending")).items.find((a) => a.user_id === employer.user_id)?.status).toBe("pending");
      });
    }

    it("a failure on our side is never counted", async () => {
      const w = world();
      const admin = await w.as("admin@lily.test");
      const employer = await pendingId(admin);
      await w.demo.set("error");
      await failure(admin.summariseEmployer(employer.user_id));
      await w.demo.set("");
      expect((await admin.summariseEmployer(employer.user_id)).usage.used_this_month).toBe(1);
    });
  });
});
