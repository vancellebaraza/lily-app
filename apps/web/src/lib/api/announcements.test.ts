import { describe, expect, it } from "vitest";
import { ApiError, createApi } from "./client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "./mock";

/** One fake server (the store) and one clock; `as` signs in on it, like switching browsers. */
function server(start = Date.parse("2026-12-03T08:00:00.000Z")) {
  const store = createMemoryStore();
  let at = start;
  const clock = { now: () => at, advance: (ms: number) => (at += ms) };
  async function as(email: string) {
    const api = createApi(createMockFetch(store, clock.now));
    await api.login({ email, password: DEMO_PASSWORD });
    return api;
  }
  return { as, clock };
}

async function failure(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error("expected the call to fail");
}

describe("mock announcements", () => {
  it("staff send one, it lists newest first with the author, and seekers see it unread", async () => {
    const { as, clock } = server();
    const admin = await as("admin@lily.test");
    const made = await admin.createAnnouncement({ title: "  First  ", body: " Hello " });
    expect(made).toMatchObject({ title: "First", body: "Hello", author_name: "Apptitude Admin", read_count: 0 });
    clock.advance(1000);
    await admin.createAnnouncement({ title: "Second", body: "Again" });
    expect((await admin.listAnnouncements()).items.map((a) => a.title)).toEqual(["Second", "First"]);

    const seeker = await as("seeker@lily.test");
    const page = await seeker.listMyAnnouncements();
    expect(page.unread_count).toBe(2);
    expect(page.items.map((a) => [a.title, a.read])).toEqual([["Second", false], ["First", false]]);
    expect(page.items[0]).not.toHaveProperty("author_name");
  });

  it("reading one and then all lowers the unread count, and staff see the read count", async () => {
    const { as } = server();
    const admin = await as("admin@lily.test");
    const first = await admin.createAnnouncement({ title: "One", body: "x" });
    await admin.createAnnouncement({ title: "Two", body: "y" });

    const seeker = await as("seeker@lily.test");
    await seeker.readAnnouncement(first.id);
    await seeker.readAnnouncement(first.id); // twice is fine
    expect((await seeker.listMyAnnouncements()).unread_count).toBe(1);
    await seeker.readAllAnnouncements();
    expect((await seeker.listMyAnnouncements()).unread_count).toBe(0);

    const again = await as("admin@lily.test");
    expect((await again.listAnnouncements()).items.map((a) => a.read_count)).toEqual([1, 1]);
  });

  it("removed ones vanish for everyone; removing twice or reading a removed one is 404", async () => {
    const { as } = server();
    const admin = await as("admin@lily.test");
    const gone = await admin.createAnnouncement({ title: "Oops", body: "x" });
    // Any staff member may remove any announcement.
    const superadmin = await as("superadmin@lily.test");
    await superadmin.removeAnnouncement(gone.id);
    expect((await superadmin.listAnnouncements()).items).toEqual([]);
    expect((await failure(superadmin.removeAnnouncement(gone.id))).status).toBe(404);

    const seeker = await as("seeker@lily.test");
    expect(await seeker.listMyAnnouncements()).toMatchObject({ items: [], unread_count: 0 });
    expect((await failure(seeker.readAnnouncement(gone.id))).status).toBe(404);
  });

  it("checks the fields and who may call", async () => {
    const { as } = server();
    const admin = await as("admin@lily.test");
    const bad = await failure(admin.createAnnouncement({ title: " ", body: "x".repeat(2001) }));
    expect(bad.status).toBe(422);
    expect(Object.keys(bad.fields).sort()).toEqual(["body", "title"]);

    const seeker = await as("seeker@lily.test");
    expect((await failure(seeker.createAnnouncement({ title: "a", body: "b" }))).status).toBe(403);
    const employer = await as("employer@lily.test");
    expect((await failure(employer.listMyAnnouncements())).status).toBe(403);
  });

  it("allows 10 a day per author, then 429 with Retry-After until the oldest is a day old", async () => {
    const { as, clock } = server();
    const admin = await as("admin@lily.test");
    for (let i = 0; i < 10; i++) {
      await admin.createAnnouncement({ title: `N${i}`, body: "x" });
      clock.advance(60_000);
    }
    const limited = await failure(admin.createAnnouncement({ title: "Eleven", body: "x" }));
    expect(limited.status).toBe(429);
    expect(limited.code).toBe("rate_limited");
    // The first went out 10 minutes ago, so the wait is a day less 10 minutes.
    expect(limited.retryAfter).toBe(24 * 3600 - 600);

    // Another admin has their own allowance.
    const superadmin = await as("superadmin@lily.test");
    await expect(superadmin.createAnnouncement({ title: "Mine", body: "x" })).resolves.toMatchObject({ title: "Mine" });
  });

  it("pages with the cursor", async () => {
    const { as, clock } = server();
    const admin = await as("admin@lily.test");
    for (let i = 0; i < 3; i++) {
      await admin.createAnnouncement({ title: `N${i}`, body: "x" });
      clock.advance(1000);
    }
    const seeker = await as("seeker@lily.test");
    const one = await seeker.listMyAnnouncements(null, 2);
    expect(one.items.map((a) => a.title)).toEqual(["N2", "N1"]);
    expect(one.unread_count).toBe(3);
    const two = await seeker.listMyAnnouncements(one.next_cursor, 2);
    expect(two.items.map((a) => a.title)).toEqual(["N0"]);
    expect(two.next_cursor).toBeNull();
  });
});
