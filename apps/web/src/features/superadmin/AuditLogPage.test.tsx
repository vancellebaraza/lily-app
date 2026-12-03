import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApi } from "@/lib/api/client";
import type { Api } from "@/lib/api/client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "@/lib/api/mock";

const { holder } = vi.hoisted(() => ({ holder: { api: null as unknown as Api } }));
vi.mock("@/lib/api", async (original) => {
  const actual = await original<typeof import("@/lib/api")>();
  return { ...actual, api: new Proxy({}, { get: (_target, key) => Reflect.get(holder.api, key) }) as Api };
});
vi.mock("@/features/auth/session", () => ({
  useSession: () => ({ user: { id: "00000000-0000-4000-8000-000000000004", email: "superadmin@lily.test", full_name: "Apptitude Superadmin", role: "superadmin" } }),
}));

import { AuditLogPage } from "./AuditLogPage";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

async function show() {
  const store = createMemoryStore();
  const api = createApi(createMockFetch(store));
  await api.login({ email: "superadmin@lily.test", password: DEMO_PASSWORD });
  holder.api = api;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AuditLogPage />
    </QueryClientProvider>,
  );
  return api;
}

/** The entry rows of the table (not the header, not the skeleton). */
async function rows() {
  await waitFor(() => expect(screen.queryAllByTestId("audit-skeleton")).toHaveLength(0));
  const table = await screen.findByRole("table", { name: /audit log entries/i });
  return within(table).getAllByRole("row").slice(1);
}

describe("superadmin: audit log page", () => {
  it("shows skeleton rows first, then 50 entries with time, who, a pill and the target", async () => {
    await show();
    expect(screen.getAllByTestId("audit-skeleton").length).toBeGreaterThan(0);
    const list = await rows();
    expect(list).toHaveLength(50);
    const first = within(list[0]);
    expect(first.getByText(/2026/)).toBeInTheDocument();
    expect(screen.getByText("Showing 1–50")).toBeInTheDocument();
    expect(screen.getAllByText("Employer approved").length).toBeGreaterThan(0);
  });

  it("pages with Older and Newer using the server's cursor", async () => {
    const user = userEvent.setup();
    const api = await show();
    const spy = vi.spyOn(api, "listAudit");
    const page1 = (await rows()).map((r) => r.textContent);
    expect(screen.getByRole("button", { name: "Newer" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: /Older/ }));
    await waitFor(() => expect(screen.getByText(/^Showing 51–/)).toBeInTheDocument());
    const page2 = (await rows()).map((r) => r.textContent);
    expect(page2.length).toBeGreaterThan(0);
    expect(page2.length).toBeLessThanOrEqual(50);
    expect(page2[0]).not.toBe(page1[0]);
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: "50", limit: 50 }));
    expect(screen.getByText("Page 2")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Newer/ }));
    await waitFor(() => expect(screen.getByText("Showing 1–50")).toBeInTheDocument());
    expect((await rows())[0].textContent).toBe(page1[0]);
  });

  it("filters by action on the server", async () => {
    const user = userEvent.setup();
    const api = await show();
    await rows();
    const spy = vi.spyOn(api, "listAudit");
    await user.selectOptions(screen.getByLabelText("Action"), "approval.reject");
    await waitFor(() => expect(spy).toHaveBeenCalledWith(expect.objectContaining({ action: "approval.reject" })));
    const list = await rows();
    expect(list.length).toBeGreaterThan(0);
    for (const row of list) expect(within(row).getByText("Employer rejected")).toBeInTheDocument();
    expect(window.location.search).toBe("?action=approval.reject");
  });

  it("filters by who did it, using the person's id", async () => {
    const user = userEvent.setup();
    const api = await show();
    await rows();
    const spy = vi.spyOn(api, "listAudit");
    await user.type(screen.getByLabelText("Who did it"), "njeri.admin@lily.test");
    await waitFor(() => expect(spy).toHaveBeenCalledWith(expect.objectContaining({ actor_id: "00000000-0000-4000-8000-000000000005" })));
    const list = await rows();
    for (const row of list) expect(row).toHaveTextContent("njeri.admin@lily.test");
  });

  it("says so when nobody matches the name typed", async () => {
    const user = userEvent.setup();
    await show();
    await rows();
    await user.type(screen.getByLabelText("Who did it"), "nobody-here");
    expect(await screen.findByText("Nobody matches “nobody-here”")).toBeInTheDocument();
  });

  it("keeps only the date range, and shows an empty state when nothing is in it", async () => {
    await show();
    await rows();
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-11-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-11-15" } });
    const list = await rows();
    expect(list.length).toBeGreaterThan(0);
    for (const row of list) expect(row.querySelector("time")!.getAttribute("dateTime")! >= "2026-10-31").toBe(true);
    for (const row of list) expect(row.querySelector("time")!.getAttribute("dateTime")! <= "2026-11-16").toBe(true);

    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2020-01-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2020-01-31" } });
    expect(await screen.findByText("No entries match these filters")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Download PDF/ })).toHaveAttribute("href", "/superadmin/audit-log/report?from=2020-01-01&to=2020-01-31");
  });

  it("warns when From is after To, and does not ask the server", async () => {
    const api = await show();
    await rows();
    const spy = vi.spyOn(api, "listAudit");
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-11-20" } });
    await rows();
    const before = spy.mock.calls.length;
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-11-01" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("after the “To” date");
    expect(screen.queryByRole("table")).toBeNull();
    expect(spy.mock.calls.length).toBe(before);
  });
});
