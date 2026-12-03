import { describe, expect, it } from "vitest";
import { ApiError, createApi } from "./client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "./mock";

const ids = { admin: "00000000-0000-4000-8000-000000000003", njeri: "00000000-0000-4000-8000-000000000005", kevin: "00000000-0000-4000-8000-000000000006" };

/** One fake server and one clock; `as` signs in on it, like switching browsers. */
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

describe("mock staff chat", () => {
  it("the superadmin sees All admins first, then every active admin, with id null until started", async () => {
    const { as } = server();
    const boss = await as("superadmin@lily.test");
    const { items } = await boss.listChatThreads();
    expect(items.map((t) => [t.kind, t.admin_name, t.id === null])).toEqual([
      ["all_admins", null, false],
      ["direct", "Apptitude Admin", true],
      ["direct", "Njeri Wambui", true],
    ]);
    // Kevin is disabled, so he is not listed and cannot be written to.
    expect((await failure(boss.sendDirectChatMessage(ids.kevin, "hi"))).status).toBe(404);
  });

  it("starting a direct thread: the admin then sees it, unread, and reading clears it", async () => {
    const { as, clock } = server();
    const boss = await as("superadmin@lily.test");
    const sent = await boss.sendDirectChatMessage(ids.admin, "  Hello  ");
    expect(sent).toMatchObject({ body: "Hello", sender_name: "Apptitude Superadmin" });
    clock.advance(1000);
    await boss.sendChatMessage(sent.thread_id, "Second");

    const admin = await as("admin@lily.test");
    const threads = (await admin.listChatThreads()).items;
    expect(threads.map((t) => t.kind)).toEqual(["direct", "all_admins"]);
    expect(threads[0]).toMatchObject({ id: sent.thread_id, unread_count: 2, last_message_preview: "Second" });
    expect(await admin.getChatUnreadCount()).toEqual({ unread_count: 2 });
    const page = await admin.listChatMessages(sent.thread_id);
    expect(page.items.map((m) => m.body)).toEqual(["Second", "Hello"]);

    await admin.readChatThread(sent.thread_id);
    expect(await admin.getChatUnreadCount()).toEqual({ unread_count: 0 });
    clock.advance(1000);
    await admin.sendChatMessage(sent.thread_id, "Thanks"); // my own never count
    expect(await admin.getChatUnreadCount()).toEqual({ unread_count: 0 });

    // Another admin cannot see it at all.
    const njeri = await as("njeri.admin@lily.test");
    expect((await njeri.listChatThreads()).items.map((t) => t.kind)).toEqual(["all_admins"]);
    expect((await failure(njeri.listChatMessages(sent.thread_id))).status).toBe(404);
  });

  it("only the superadmin writes to All admins; every admin reads it", async () => {
    const { as } = server();
    const boss = await as("superadmin@lily.test");
    const all = (await boss.listChatThreads()).items[0];
    await boss.sendChatMessage(all.id!, "To everyone");
    const admin = await as("admin@lily.test");
    expect((await admin.listChatMessages(all.id!)).items[0].body).toBe("To everyone");
    expect((await failure(admin.sendChatMessage(all.id!, "me too"))).status).toBe(403);
    expect((await failure(admin.sendDirectChatMessage(ids.njeri, "hi"))).status).toBe(403);
  });

  it("checks the message and who may call", async () => {
    const { as } = server();
    const boss = await as("superadmin@lily.test");
    const bad = await failure(boss.sendDirectChatMessage(ids.admin, "x".repeat(2001)));
    expect(bad.status).toBe(422);
    expect((await failure(boss.sendDirectChatMessage(ids.admin, "   "))).status).toBe(422);
    const seeker = await as("seeker@lily.test");
    expect((await failure(seeker.listChatThreads())).status).toBe(403);
  });

  it("allows 30 messages in 10 minutes, then 429 with Retry-After", async () => {
    const { as, clock } = server();
    const boss = await as("superadmin@lily.test");
    for (let i = 0; i < 30; i++) {
      await boss.sendDirectChatMessage(ids.admin, `m${i}`);
      clock.advance(10_000);
    }
    const limited = await failure(boss.sendDirectChatMessage(ids.admin, "one more"));
    expect(limited.status).toBe(429);
    expect(limited.retryAfter).toBe(600 - 300);
  });

  it("pages earlier messages with the cursor", async () => {
    const { as, clock } = server();
    const boss = await as("superadmin@lily.test");
    let thread = "";
    for (let i = 0; i < 55; i++) {
      thread = (await boss.sendDirectChatMessage(ids.admin, `m${i}`)).thread_id;
      clock.advance(30_000); // slow enough to stay under the limit
    }
    const first = await boss.listChatMessages(thread);
    expect(first.items).toHaveLength(50);
    expect(first.items[0].body).toBe("m54");
    const more = await boss.listChatMessages(thread, first.next_cursor);
    expect(more.items.map((m) => m.body)).toEqual(["m4", "m3", "m2", "m1", "m0"]);
    expect(more.next_cursor).toBeNull();
  });
});
