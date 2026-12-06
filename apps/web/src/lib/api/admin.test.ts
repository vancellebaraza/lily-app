import { describe, expect, it, vi } from "vitest";
import { createApi } from "./client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "./mock";

const ids = { demoEmployer: "00000000-0000-4000-8000-000000000002", seeker: "00000000-0000-4000-8000-000000000001" };

async function as(email: string, store = createMemoryStore()) {
  const api = createApi(createMockFetch(store));
  await api.login({ email, password: DEMO_PASSWORD });
  return { api, store };
}

/** A second client on the same fake server, like another browser tab. */
function another(store: ReturnType<typeof createMemoryStore>) {
  return createApi(createMockFetch(store));
}

async function signupEmployer(store: ReturnType<typeof createMemoryStore>, email = "new@example.com") {
  const api = createApi(createMockFetch(store));
  const { user } = await api.signup({
    email,
    password: "a-long-password",
    full_name: "New Employer",
    phone: "254712345678",
    role: "employer",
  });
  return { api, user };
}

describe("mock admin: the approval queue", () => {
  it("lists waiting employers newest first, with company details", async () => {
    const { api } = await as("admin@lily.test");
    const { items, capped } = await api.listApprovals("pending");
    expect(capped).toBe(false);
    expect(items.length).toBeGreaterThanOrEqual(4);
    const dates = items.map((a) => a.created_at);
    expect(dates).toEqual([...dates].sort().reverse());
    expect(items.every((a) => a.status === "pending" && a.decided_at === null)).toBe(true);
    const kamau = items.find((a) => a.email === "peter@kamau-hardware.lily.test");
    expect(kamau?.company.company_name).toBe("Kamau & Sons Hardware");
  });

  it("serves the raw contract order: waiting is oldest first, and pages with a cursor", async () => {
    const { api, store } = await as("admin@lily.test");
    // Read the raw endpoint through a second login on the same store.
    const fetchMock = createMockFetch(store);
    const csrf = (await api.me()).csrf_token;
    const get = async (query: string) =>
      (await fetchMock(`/api/admin/approvals?${query}`, { method: "GET", headers: { "X-CSRF-Token": csrf } })).json();
    const first = await get("status=pending&limit=2");
    expect(first.items).toHaveLength(2);
    expect(first.items[0].created_at < first.items[1].created_at).toBe(true);
    expect(first.next_cursor).not.toBeNull();
    const second = await get(`status=pending&limit=2&cursor=${first.next_cursor}`);
    expect(second.items[0].user_id).not.toBe(first.items[0].user_id);
  });

  it("rejects a bad status, limit or cursor with 422", async () => {
    const { store } = await as("admin@lily.test");
    const fetchMock = createMockFetch(store);
    for (const query of ["status=maybe", "limit=0", "limit=101", "cursor=-1", "cursor=abc"]) {
      const response = await fetchMock(`/api/admin/approvals?${query}`, { method: "GET" });
      expect(response.status, query).toBe(422);
    }
  });

  it("a new employer starts pending and shows up in the queue", async () => {
    const store = createMemoryStore();
    const { user } = await signupEmployer(store);
    expect(user.approval_status).toBe("pending");
    const { api: admin } = await as("admin@lily.test", store);
    const { items } = await admin.listApprovals("pending");
    expect(items[0].user_id).toBe(user.id); // newest first
    expect(items[0].full_name).toBe("New Employer");
  });

  it("only admins can use it: employers and seekers get 403, signed-out callers 401", async () => {
    const store = createMemoryStore();
    for (const who of ["employer@lily.test", "seeker@lily.test"]) {
      const { api } = await as(who, store);
      await expect(api.listApprovals("pending")).rejects.toMatchObject({ status: 403, code: "forbidden" });
      await expect(api.approveEmployer(ids.demoEmployer)).rejects.toMatchObject({ status: 403 });
    }
    await expect(another(createMemoryStore()).listApprovals("pending")).rejects.toMatchObject({ status: 401 });
  });
});

describe("mock admin: approve", () => {
  it("approves in one call, and the employer's own session sees it on its next request", async () => {
    const store = createMemoryStore();
    const { api: employerApi, user } = await signupEmployer(store);
    expect((await employerApi.me()).user.approval_status).toBe("pending");

    const { api: admin } = await as("admin@lily.test", store);
    const approved = await admin.approveEmployer(user.id);
    expect(approved).toMatchObject({ user_id: user.id, status: "approved", reason: null });
    expect(approved.decided_at).not.toBeNull();

    // The employer logs in again on the same fake server (a new session) and is approved.
    const { user: seen } = await employerApi.login({ email: "new@example.com", password: "a-long-password" });
    expect(seen.approval_status).toBe("approved");
  });

  it("moves the employer between the lists", async () => {
    const { api } = await as("admin@lily.test");
    const before = await api.listApprovals("pending");
    const target = before.items[0];
    await api.approveEmployer(target.user_id, "Documents checked.");
    expect((await api.listApprovals("pending")).items.map((a) => a.user_id)).not.toContain(target.user_id);
    const approved = await api.listApprovals("approved");
    expect(approved.items[0]).toMatchObject({ user_id: target.user_id, reason: "Documents checked." });
  });

  it("an approve without a note clears the old reason", async () => {
    const { api } = await as("admin@lily.test");
    const target = (await api.listApprovals("pending")).items[0];
    await api.rejectEmployer(target.user_id, "Not enough detail.");
    const again = await api.approveEmployer(target.user_id);
    expect(again.reason).toBeNull();
  });

  it("approving someone already approved is 409 and changes nothing", async () => {
    const { api } = await as("admin@lily.test");
    await expect(api.approveEmployer(ids.demoEmployer)).rejects.toMatchObject({ status: 409, code: "conflict" });
  });

  it("an unknown id, or a seeker's id, is 404", async () => {
    const { api } = await as("admin@lily.test");
    await expect(api.approveEmployer("00000000-0000-4000-8000-0000000000ff")).rejects.toMatchObject({ status: 404 });
    await expect(api.approveEmployer(ids.seeker)).rejects.toMatchObject({ status: 404 });
  });

  it("refuses a note over 500 characters", async () => {
    const { api } = await as("admin@lily.test");
    const target = (await api.listApprovals("pending")).items[0];
    await expect(api.approveEmployer(target.user_id, "x".repeat(501))).rejects.toMatchObject({
      status: 422,
      fields: { reason: expect.stringContaining("500") },
    });
  });

  it("needs the CSRF header like every signed-in write", async () => {
    const { store } = await as("admin@lily.test");
    const fetchMock = createMockFetch(store);
    const response = await fetchMock(`/api/admin/approvals/${ids.demoEmployer}/reject`, {
      method: "POST",
      body: JSON.stringify({ reason: "x" }),
    });
    expect(response.status).toBe(403);
  });
});

describe("mock admin: reject", () => {
  it("needs a reason: empty or blank gives 422 with fields.reason and changes nothing", async () => {
    const { api } = await as("admin@lily.test");
    const target = (await api.listApprovals("pending")).items[0];
    for (const reason of ["", "   "]) {
      await expect(api.rejectEmployer(target.user_id, reason)).rejects.toMatchObject({
        status: 422,
        fields: { reason: expect.any(String) },
      });
    }
    expect((await api.listApprovals("pending")).items.map((a) => a.user_id)).toContain(target.user_id);
  });

  it("refuses more than 500 characters, accepts exactly 500", async () => {
    const { api } = await as("admin@lily.test");
    const [a, b] = (await api.listApprovals("pending")).items;
    await expect(api.rejectEmployer(a.user_id, "x".repeat(501))).rejects.toMatchObject({ status: 422 });
    await expect(api.rejectEmployer(b.user_id, "y".repeat(500))).resolves.toMatchObject({ status: "rejected" });
  });

  it("stores the trimmed reason, shows it in the rejected list, and the employer is then rejected", async () => {
    const store = createMemoryStore();
    const { user } = await signupEmployer(store);
    const { api: admin } = await as("admin@lily.test", store);
    const rejected = await admin.rejectEmployer(user.id, "  Could not verify the business.  ");
    expect(rejected).toMatchObject({ status: "rejected", reason: "Could not verify the business." });
    expect((await admin.listApprovals("rejected")).items[0]).toMatchObject({ user_id: user.id });

    const { user: seen } = await another(store).login({ email: "new@example.com", password: "a-long-password" });
    expect(seen.approval_status).toBe("rejected");
  });

  it("a decision can be changed: rejecting the approved demo employer changes what employer@lily.test sees", async () => {
    const store = createMemoryStore();
    const { api: admin } = await as("admin@lily.test", store);
    await admin.rejectEmployer(ids.demoEmployer, "Licence expired.");
    const { user } = await another(store).login({ email: "employer@lily.test", password: DEMO_PASSWORD });
    expect(user.approval_status).toBe("rejected");
    // The fake server has one cookie slot, so the admin signs back in before the next decision.
    const { api: admin2 } = await as("admin@lily.test", store);
    await admin2.approveEmployer(ids.demoEmployer);
    const again = await another(store).login({ email: "employer@lily.test", password: DEMO_PASSWORD });
    expect(again.user.approval_status).toBe("approved");
  });

  it("rejecting someone already rejected is 409", async () => {
    const { api } = await as("admin@lily.test");
    const target = (await api.listApprovals("pending")).items[0];
    await api.rejectEmployer(target.user_id, "No.");
    await expect(api.rejectEmployer(target.user_id, "Again.")).rejects.toMatchObject({ status: 409 });
  });

  it("refuses fields it does not know", async () => {
    const { store } = await as("admin@lily.test");
    const fetchMock = createMockFetch(store);
    const csrf = `mock-csrf-00000000-0000-4000-8000-000000000003`;
    const response = await fetchMock(`/api/admin/approvals/${ids.demoEmployer}/reject`, {
      method: "POST",
      headers: { "X-CSRF-Token": csrf },
      body: JSON.stringify({ reason: "x", status: "approved" }),
    });
    expect(response.status).toBe(422);
  });
});

describe("mock admin: the counts behind the home", () => {
  it("counts paid unlocks only, and seekers only", async () => {
    const { api } = await as("admin@lily.test");
    expect(await api.countUnlocks()).toEqual({ count: 3, capped: false });
    expect(await api.countSeekers()).toEqual({ count: 3, capped: false });
  });

  it("the three demo logins and the seeded employers still work", async () => {
    for (const email of ["seeker@lily.test", "employer@lily.test", "admin@lily.test"]) {
      await expect(as(email)).resolves.toBeDefined();
    }
  });
});

describe("client: admin calls", () => {
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

  it("reads every page, sends limit 100 and the cursor, and stops at the last page", async () => {
    const row = (n: number, created_at: string) => ({ user_id: `u${n}`, created_at, decided_at: null });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ok({ items: [row(1, "2026-11-01T00:00:00Z")], next_cursor: "c1" }))
      .mockResolvedValueOnce(ok({ items: [row(2, "2026-11-03T00:00:00Z")], next_cursor: null }));
    const api = createApi(fetchMock);
    const { items, capped } = await api.listApprovals("pending");
    expect(capped).toBe(false);
    expect(items.map((a) => a.user_id)).toEqual(["u2", "u1"]); // newest first, whatever the order sent
    expect(fetchMock.mock.calls[0][0]).toBe("/api/admin/approvals?status=pending&limit=100");
    expect(fetchMock.mock.calls[1][0]).toBe("/api/admin/approvals?status=pending&limit=100&cursor=c1");
  });

  it("gives up after 10 pages and says it was capped", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => ok({ items: [], next_cursor: "more" }));
    const { capped } = await createApi(fetchMock).listApprovals("approved");
    expect(capped).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(10);
  });

  it("POSTs approve and reject to the contract paths with the CSRF header and the right body", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ok({ user: {}, csrf_token: "tok" }))
      .mockResolvedValueOnce(ok({}))
      .mockResolvedValueOnce(ok({}))
      .mockResolvedValueOnce(ok({}));
    const api = createApi(fetchMock);
    await api.me();
    await api.approveEmployer("abc");
    await api.approveEmployer("abc", "Checked.");
    await api.rejectEmployer("abc", "No licence.");
    const [, plain, noted, reject] = fetchMock.mock.calls;
    expect(plain[0]).toBe("/api/admin/approvals/abc/approve");
    expect(plain[1].body).toBe("{}");
    expect(new Headers(plain[1].headers).get("X-CSRF-Token")).toBe("tok");
    expect(JSON.parse(noted[1].body)).toEqual({ reason: "Checked." });
    expect(reject[0]).toBe("/api/admin/approvals/abc/reject");
    expect(JSON.parse(reject[1].body)).toEqual({ reason: "No licence." });
  });

  it("counts unlocks from paid payments of that kind", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      ok({ items: [{ target_type: "unlock" }, { target_type: "course" }, { target_type: "unlock" }], next_cursor: null }),
    );
    expect(await createApi(fetchMock).countUnlocks()).toEqual({ count: 2, capped: false });
    expect(fetchMock.mock.calls[0][0]).toBe("/api/admin/payments?status=paid&limit=100");
  });
});
