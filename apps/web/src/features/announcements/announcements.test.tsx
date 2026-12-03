import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, createApi } from "@/lib/api/client";
import type { Api } from "@/lib/api/client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "@/lib/api/mock";

// The pages call the real `api` object; here it is one built on the fake server.
const { holder } = vi.hoisted(() => ({ holder: { api: null as unknown as Api } }));
vi.mock("@/lib/api", async (original) => {
  const actual = await original<typeof import("@/lib/api")>();
  return { ...actual, api: new Proxy({}, { get: (_target, key) => Reflect.get(holder.api, key) }) as Api };
});

import { SeekerAnnouncementsPage, SeekerAnnouncementsPanel } from "./SeekerAnnouncements";
import { StaffAnnouncementsPage } from "./StaffAnnouncementsPage";
import { UNREAD_KEY } from "./useAnnouncements";
import { readByWords, sendErrorWords, waitWords } from "./words";

afterEach(cleanup);

const store = () => createMemoryStore();
async function as(email: string, on: ReturnType<typeof createMemoryStore>) {
  const api = createApi(createMockFetch(on));
  await api.login({ email, password: DEMO_PASSWORD });
  return api;
}

function show(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
  return client;
}

describe("wording", () => {
  it("turns Retry-After into plain words, rounding up", () => {
    expect(waitWords(30)).toBe("in under a minute");
    expect(waitWords(61)).toBe("in about 2 minutes");
    expect(waitWords(3600)).toBe("in about 1 hour");
    expect(waitWords(3601)).toBe("in about 2 hours");
    expect(waitWords(null)).toBe("later today");
    expect(sendErrorWords(new ApiError(429, "rate_limited", "x", {}, 5 * 3600))).toBe(
      "You have sent the most announcements allowed for one day. You can send another in about 5 hours.",
    );
    expect(readByWords(1)).toBe("Read by 1 job seeker");
    expect(readByWords(1200)).toBe("Read by 1,200 job seekers");
  });
});

describe("staff announcements page", () => {
  it("sends one: the button waits for both fields, counters count, and it tops the list", async () => {
    const user = userEvent.setup();
    holder.api = await as("admin@lily.test", store());
    show(<StaffAnnouncementsPage />);
    expect(await screen.findByText("No announcements yet.")).toBeInTheDocument();

    const send = screen.getByRole("button", { name: "Send to all job seekers" });
    expect(send).toBeDisabled();
    await user.type(screen.getByLabelText("Title"), "Courses");
    expect(screen.getByText(/^7 of 120/)).toBeInTheDocument();
    expect(send).toBeDisabled();
    await user.type(screen.getByLabelText("Message"), "Start in January");
    expect(send).toBeEnabled();
    await user.click(send);

    expect(await screen.findByText("Sent. Job seekers will see it under the bell.")).toBeInTheDocument();
    const row = (await screen.findByRole("heading", { name: "Courses" })).closest("article") as HTMLElement;
    expect(within(row).getByText("By Apptitude Admin")).toBeInTheDocument();
    expect(within(row).getByText("Read by 0 job seekers")).toBeInTheDocument();
    expect(screen.getByLabelText("Title")).toHaveValue("");
  });

  it("shows the daily limit in plain words", async () => {
    const user = userEvent.setup();
    const api = await as("admin@lily.test", store());
    vi.spyOn(api, "createAnnouncement").mockRejectedValue(new ApiError(429, "rate_limited", "x", {}, 2 * 3600));
    holder.api = api;
    show(<StaffAnnouncementsPage />);
    await screen.findByText("No announcements yet.");
    await user.type(screen.getByLabelText("Title"), "a");
    await user.type(screen.getByLabelText("Message"), "b");
    await user.click(screen.getByRole("button", { name: "Send to all job seekers" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("You can send another in about 2 hours.");
  });

  it("removes one only after the confirm step, and it leaves at once", async () => {
    const user = userEvent.setup();
    const api = await as("admin@lily.test", store());
    await api.createAnnouncement({ title: "Old news", body: "x" });
    holder.api = api;
    show(<StaffAnnouncementsPage />);
    await user.click(await screen.findByRole("button", { name: "Remove “Old news”" }));
    expect(screen.getByRole("button", { name: "Keep it" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Keep it" }));
    expect(screen.getByRole("heading", { name: "Old news" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Remove “Old news”" }));
    await user.click(screen.getByRole("button", { name: "Yes, remove" }));
    expect(screen.queryByRole("heading", { name: "Old news" })).toBeNull();
    expect(await screen.findByText("No announcements yet.")).toBeInTheDocument();
    expect((await api.listAnnouncements()).items).toEqual([]);
  });
});

describe("job seeker announcements", () => {
  async function withTwo() {
    const on = store();
    const admin = await as("admin@lily.test", on);
    await admin.createAnnouncement({ title: "First", body: "Older one" });
    await new Promise((r) => setTimeout(r, 5));
    await admin.createAnnouncement({ title: "Second", body: "Newer one" });
    const seeker = await as("seeker@lily.test", on);
    holder.api = seeker;
    return seeker;
  }

  it("says so when there are none", async () => {
    holder.api = await as("seeker@lily.test", store());
    show(<SeekerAnnouncementsPage />);
    expect(await screen.findByText("No announcements yet.")).toBeInTheDocument();
  });

  it("opening one shows it all, marks it read and lowers the bell", async () => {
    const user = userEvent.setup();
    const seeker = await withTwo();
    const read = vi.spyOn(seeker, "readAnnouncement");
    const client = show(<SeekerAnnouncementsPanel />);

    const newest = await screen.findByRole("button", { name: /Unread: Second/ });
    expect(screen.getAllByRole("button", { name: /^Unread:/ })).toHaveLength(2);
    expect(screen.getByText("2 unread")).toBeInTheDocument();
    await waitFor(() => expect(client.getQueryData(UNREAD_KEY)).toBe(2));

    await user.click(newest);
    expect(newest).toHaveAttribute("aria-expanded", "true");
    expect(read).toHaveBeenCalledWith(expect.any(String));
    await waitFor(() => expect(client.getQueryData(UNREAD_KEY)).toBe(1));
    expect(screen.getByText("1 unread")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the announcements page" })).toHaveAttribute("href", "/seeker/announcements");
  });

  it("mark all as read clears every dot", async () => {
    const user = userEvent.setup();
    await withTwo();
    const client = show(<SeekerAnnouncementsPage />);
    await user.click(await screen.findByRole("button", { name: "Mark all as read" }));
    expect(await screen.findByText("All read.")).toBeInTheDocument();
    expect(screen.queryAllByRole("button", { name: /^Unread:/ })).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Mark all as read" })).toBeNull();
    await waitFor(() => expect(client.getQueryData(UNREAD_KEY)).toBe(0));
  });
});
