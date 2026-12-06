import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/Toast";
import { createApi } from "@/lib/api/client";
import type { Api } from "@/lib/api/client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "@/lib/api/mock";

const { holder } = vi.hoisted(() => ({ holder: { api: null as unknown as Api } }));
vi.mock("@/lib/api", async (original) => {
  const actual = await original<typeof import("@/lib/api")>();
  return { ...actual, api: new Proxy({}, { get: (_target, key) => Reflect.get(holder.api, key) }) as Api };
});

import { EmployersPage } from "./EmployersPage";
import { EmployersReport } from "./reports";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

async function signIn() {
  const api = createApi(createMockFetch(createMemoryStore()));
  await api.login({ email: "superadmin@lily.test", password: DEMO_PASSWORD });
  holder.api = api;
  return api;
}
function wrap(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  );
}
const table = () => screen.getByRole("table", { name: /employers/i });
const bodyRows = () => within(table()).getAllByRole("row").slice(1);
const tile = (label: string) => within(screen.getByRole("list", { name: "Employer numbers" })).getByText(label).closest("li") as HTMLElement;

describe("superadmin: employers page", () => {
  it("shows the numbers, and the waiting employers first", async () => {
    await signIn();
    wrap(<EmployersPage />);
    await screen.findByText("Savannah Logistics Ltd");
    expect(tile("Total employers")).toHaveTextContent("6");
    expect(tile("Waiting for approval")).toHaveTextContent("4");
    expect(tile("Approved")).toHaveTextContent("1");
    expect(tile("Rejected")).toHaveTextContent("1");
    expect(screen.getByRole("button", { name: "Waiting" })).toHaveAttribute("aria-pressed", "true");
    expect(bodyRows()).toHaveLength(4);
    for (const row of bodyRows()) expect(within(row).getByText("Waiting")).toBeInTheDocument();
  });

  it("tabs and search narrow the list, with an empty state", async () => {
    const user = userEvent.setup();
    await signIn();
    wrap(<EmployersPage />);
    await screen.findByText("Savannah Logistics Ltd");
    await user.click(screen.getByRole("button", { name: "Approved" }));
    expect(bodyRows()).toHaveLength(1);
    expect(bodyRows()[0]).toHaveTextContent("Otieno Traders");

    await user.click(screen.getByRole("button", { name: "All" }));
    expect(bodyRows()).toHaveLength(6);
    const search = screen.getByRole("searchbox", { name: /search employers/i });
    await user.type(search, "savannah");
    expect(bodyRows()).toHaveLength(1);
    await user.clear(search);
    await user.type(search, "grace@lily-noprofile");
    expect(within(bodyRows()[0]).getByText("Company name not given")).toBeInTheDocument();
    await user.clear(search);
    await user.type(search, "zzz");
    expect(screen.getByText("No employer matches “zzz”")).toBeInTheDocument();
    expect(window.location.search).toBe("?tab=all&q=zzz");
  });

  it("a row opens a panel with the full details", async () => {
    const user = userEvent.setup();
    await signIn();
    wrap(<EmployersPage />);
    await user.click(await screen.findByText("Savannah Logistics Ltd"));
    const panel = screen.getByRole("dialog", { name: "Savannah Logistics Ltd" });
    expect(panel).toHaveAttribute("aria-modal", "true");
    expect(panel).toHaveTextContent("Transport and logistics");
    expect(panel).toHaveTextContent("Mombasa");
    expect(panel).toHaveTextContent("Amina Hassan");
    expect(within(panel).getByRole("link", { name: /savannah-logistics/ })).toHaveAttribute("target", "_blank");
    expect(panel).toHaveTextContent("Jobs postedNot available yet");
    await waitFor(() => expect(within(panel).getByText("Unlocked candidates").nextElementSibling).toHaveTextContent("0"));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("approve asks first, can be cancelled, then approves", async () => {
    const user = userEvent.setup();
    const api = await signIn();
    const approve = vi.spyOn(api, "approveEmployer");
    wrap(<EmployersPage />);
    await screen.findByText("Savannah Logistics Ltd");
    await user.click(screen.getByRole("button", { name: "View Savannah Logistics Ltd" }));
    const panel = screen.getByRole("dialog", { name: "Savannah Logistics Ltd" });
    await user.click(within(panel).getByRole("button", { name: "Approve" }));
    const ask = within(panel).getByRole("group", { name: "Approve Savannah Logistics Ltd?" });
    await user.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(approve).not.toHaveBeenCalled();

    await user.click(within(panel).getByRole("button", { name: "Approve" }));
    await user.click(within(panel).getByRole("button", { name: "Yes, approve" }));
    await waitFor(() => expect(approve).toHaveBeenCalledWith("00000000-0000-4000-8000-000000000022", undefined));
    await waitFor(() => expect(within(screen.getByRole("dialog")).getByText("Approved", { selector: "span" })).toBeInTheDocument());
    expect(within(screen.getByRole("dialog")).queryByRole("button", { name: "Approve" })).toBeNull();
    await waitFor(() => expect(tile("Approved")).toHaveTextContent("2"));
  });

  it("reject needs a reason, then rejects with it", async () => {
    const user = userEvent.setup();
    const api = await signIn();
    const reject = vi.spyOn(api, "rejectEmployer");
    wrap(<EmployersPage />);
    await user.click(await screen.findByText("Kamau & Sons Hardware"));
    const panel = screen.getByRole("dialog", { name: "Kamau & Sons Hardware" });
    await user.click(within(panel).getByRole("button", { name: "Reject" }));
    const box = within(panel).getByLabelText(/Reason/);
    expect(box).toHaveFocus();
    await user.click(within(panel).getByRole("button", { name: "Yes, reject" }));
    expect(within(panel).getByText(/Give a reason/)).toBeInTheDocument();
    expect(box).toHaveAttribute("aria-invalid", "true");
    expect(reject).not.toHaveBeenCalled();

    await user.type(box, "We could not confirm the business registration.");
    await user.click(within(panel).getByRole("button", { name: "Yes, reject" }));
    await waitFor(() => expect(reject).toHaveBeenCalledWith("00000000-0000-4000-8000-000000000021", "We could not confirm the business registration."));
    const after = screen.getByRole("dialog");
    await waitFor(() => expect(within(after).getByText("Rejected", { selector: "span" })).toBeInTheDocument());
    expect(after).toHaveTextContent("We could not confirm the business registration.");
  });

  it("the report has the logo, the numbers and every employer in the view", async () => {
    await signIn();
    wrap(<EmployersReport tab="all" query="" />);
    await waitFor(() => expect(screen.getByRole("article", { name: "Employers report" })).toHaveAttribute("data-report-ready", "true"));
    expect(screen.getByRole("img", { name: "Apptitude" })).toBeInTheDocument();
    expect(screen.getByText("All employers")).toBeInTheDocument();
    expect(within(screen.getByRole("table", { name: /employers/i })).getAllByRole("row")).toHaveLength(7);
    expect(screen.getByText("6 employers, newest sign-up first.")).toBeInTheDocument();
  });

  it("the Download PDF link carries the tab and search", async () => {
    const user = userEvent.setup();
    await signIn();
    wrap(<EmployersPage />);
    await screen.findByText("Savannah Logistics Ltd");
    await user.click(screen.getByRole("button", { name: "Rejected" }));
    expect(screen.getByRole("link", { name: /Download PDF/ })).toHaveAttribute("href", "/superadmin/employers/report?tab=rejected");
  });
});
