import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, createApi } from "@/lib/api/client";
import type { Api } from "@/lib/api/client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "@/lib/api/mock";

// The chat calls the real `api` object and reads who is signed in; here both come from the fake server.
const { holder } = vi.hoisted(() => ({ holder: { api: null as unknown as Api, userId: "" } }));
vi.mock("@/lib/api", async (original) => {
  const actual = await original<typeof import("@/lib/api")>();
  return { ...actual, api: new Proxy({}, { get: (_target, key) => Reflect.get(holder.api, key) }) as Api };
});
vi.mock("@/features/auth/session", () => ({ useSession: () => ({ user: { id: holder.userId } }) }));

import { ChatView } from "./ChatView";
import { UNREAD_KEY } from "./useStaffChat";
import { dayLabel, listTime, sendErrorWords } from "./words";

afterEach(cleanup);

const ids = { admin: "00000000-0000-4000-8000-000000000003", superadmin: "00000000-0000-4000-8000-000000000004" };

async function as(email: string, store: ReturnType<typeof createMemoryStore>) {
  const api = createApi(createMockFetch(store));
  await api.login({ email, password: DEMO_PASSWORD });
  return api;
}

function show(role: "admin" | "superadmin") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <div data-area="admin">
        <ChatView role={role} />
      </div>
    </QueryClientProvider>,
  );
  return client;
}

describe("wording", () => {
  it("says times and errors plainly", () => {
    const now = Date.parse("2026-12-03T09:00:00.000Z");
    expect(dayLabel("2026-12-03T05:00:00.000Z", now)).toBe("Today");
    expect(dayLabel("2026-12-02T05:00:00.000Z", now)).toBe("Yesterday");
    expect(dayLabel("2026-11-24T05:00:00.000Z", now)).toBe("Tuesday, 24 November 2026");
    expect(listTime("2026-12-03T05:00:00.000Z", now)).toBe("08:00"); // Nairobi time
    expect(listTime("2026-12-01T05:00:00.000Z", now)).toBe("1 Dec");
    expect(sendErrorWords(new ApiError(429, "rate_limited", "x", {}, 240))).toBe("You are sending messages too quickly. You can send again in about 4 minutes.");
  });
});

describe("staff chat", () => {
  it("superadmin: All admins first, search finds an admin, and Enter starts a new conversation", async () => {
    const user = userEvent.setup();
    const store = createMemoryStore();
    const api = await as("superadmin@lily.test", store);
    const direct = vi.spyOn(api, "sendDirectChatMessage");
    holder.api = api;
    holder.userId = ids.superadmin;
    show("superadmin");

    const list = await screen.findByRole("list", { name: "Conversations" });
    expect(within(list).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["All admins", "Apptitude Admin", "Njeri Wambui"]);
    await user.type(screen.getByLabelText("Search admins"), "njeri");
    expect(within(list).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["All admins", "Njeri Wambui"]);
    await user.clear(screen.getByLabelText("Search admins"));

    await user.click(within(list).getByRole("button", { name: "Apptitude Admin" }));
    expect(screen.getByText(/Write the first one below/)).toBeInTheDocument();
    const box = screen.getByLabelText("Message");
    await user.type(box, "Line one{Shift>}{Enter}{/Shift}line two");
    expect(box).toHaveValue("Line one\nline two");
    expect(direct).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");

    await waitFor(() => expect(direct).toHaveBeenCalledWith(ids.admin, "Line one\nline two"));
    const conversation = await screen.findByRole("region", { name: "Apptitude Admin" });
    expect(await within(conversation).findByText(/Line one/)).toBeInTheDocument();
    expect(within(conversation).getByText("You:")).toBeInTheDocument();
    expect(box).toHaveValue("");
  });

  it("admin: All admins is read only, and opening an unread thread clears its badge at once", async () => {
    const user = userEvent.setup();
    const store = createMemoryStore();
    const boss = await as("superadmin@lily.test", store);
    const all = (await boss.listChatThreads()).items[0];
    await boss.sendChatMessage(all.id!, "Hello admins");
    await boss.sendDirectChatMessage(ids.admin, "Just for you");

    const api = await as("admin@lily.test", store);
    const read = vi.spyOn(api, "readChatThread");
    holder.api = api;
    holder.userId = ids.admin;
    const client = show("admin");

    await user.click(await screen.findByRole("button", { name: "All admins, 1 unread" }));
    expect(await within(await screen.findByRole("region", { name: "All admins" })).findByText("Hello admins")).toBeInTheDocument();
    expect(screen.getByText("Only the superadmin can post here.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Message")).toBeNull();
    expect(screen.getByRole("button", { name: "All admins" })).toBeInTheDocument();
    expect(read).toHaveBeenCalledWith(all.id);
    await waitFor(() => expect(client.getQueryData(UNREAD_KEY)).toBe(1));

    await user.click(screen.getByRole("button", { name: "Superadmin, 1 unread" }));
    expect(await within(await screen.findByRole("region", { name: "Superadmin" })).findByText("Just for you")).toBeInTheDocument();
    expect(screen.getByLabelText("Message")).toBeInTheDocument();
    await waitFor(() => expect(client.getQueryData(UNREAD_KEY)).toBe(0));
  });

  it("shows the rate limit in plain words and keeps the text", async () => {
    const user = userEvent.setup();
    const api = await as("superadmin@lily.test", createMemoryStore());
    vi.spyOn(api, "sendDirectChatMessage").mockRejectedValue(new ApiError(429, "rate_limited", "x", {}, 120));
    holder.api = api;
    holder.userId = ids.superadmin;
    show("superadmin");
    await user.click(await screen.findByRole("button", { name: "Njeri Wambui" }));
    await user.type(screen.getByLabelText("Message"), "Hi{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("You can send again in about 2 minutes.");
    expect(screen.getByLabelText("Message")).toHaveValue("Hi");
  });
});
