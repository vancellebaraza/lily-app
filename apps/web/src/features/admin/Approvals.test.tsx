import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/Toast";
import { createApi } from "@/lib/api/client";
import type { Api } from "@/lib/api/client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "@/lib/api/mock";

// The screens call the real `api` object. Here it is one built on the fake server, logged in as admin,
// or a stub for the loading and error cases.
const { holder } = vi.hoisted(() => ({ holder: { api: null as unknown as Api } }));
vi.mock("@/lib/api", async (original) => {
  const actual = await original<typeof import("@/lib/api")>();
  return { ...actual, api: new Proxy({}, { get: (_target, key) => Reflect.get(holder.api, key) }) as Api };
});

import { ApprovalsView } from "./ApprovalsView";

let desktop = false;
beforeEach(() => {
  desktop = false;
  window.matchMedia = ((query: string) => ({ matches: desktop && query.includes("1024"), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function adminApi() {
  const store = createMemoryStore();
  const api = createApi(createMockFetch(store));
  await api.login({ email: "admin@lily.test", password: DEMO_PASSWORD });
  return api;
}

/** Holds the open employer like the address would. */
function Screen({ start = null }: { start?: string | null }) {
  const [id, setId] = useState<string | null>(start);
  return <ApprovalsView selectedId={id} onSelect={setId} />;
}

function show(start: string | null = null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <Screen start={start} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

const rowNamed = (name: string) => screen.getByRole("button", { name: new RegExp(name) });

describe("approvals: the list", () => {
  it("shows waiting employers newest first, each with company, contact person, date and status", async () => {
    holder.api = await adminApi();
    show();
    const list = await screen.findByRole("list", { name: /Waiting/ });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(4);
    expect(rows[0]).toHaveTextContent("Company name not given"); // Grace, 7 Nov
    expect(rows[0]).toHaveTextContent("Grace Njeri");
    expect(rows[0]).toHaveTextContent("7 Nov 2026");
    expect(rows[0]).toHaveTextContent("Waiting");
    expect(rows[1]).toHaveTextContent("Nyali Coastal Hospitality and Tourism Services Holdings Limited");
    expect(rows[3]).toHaveTextContent("Kamau & Sons Hardware");
    expect(screen.getByRole("heading", { level: 2, name: /Waiting/ })).toHaveTextContent("4");
  });

  it("has a tab for approved and for rejected employers", async () => {
    holder.api = await adminApi();
    show();
    await screen.findByRole("list");
    await userEvent.click(screen.getByRole("button", { name: "Approved" }));
    expect(await screen.findByRole("button", { name: /Otieno Traders/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Rejected" }));
    expect(await screen.findByRole("button", { name: /Dukawalla Imports/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rejected" })).toHaveAttribute("aria-pressed", "true");
  });

  it("shows a loading state, then an error with Try again that works", async () => {
    const real = await adminApi();
    let fail = true;
    holder.api = {
      ...real,
      listApprovals: (status: Parameters<Api["listApprovals"]>[0]) =>
        fail ? Promise.reject(new Error("down")) : real.listApprovals(status),
    } as unknown as Api;
    show();
    expect(screen.getByRole("status", { name: "Loading employers" })).toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t load this list");
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("list")).toBeInTheDocument();
  });

  it("has a real empty state, per tab", async () => {
    holder.api = { listApprovals: () => Promise.resolve({ items: [], capped: false }) } as unknown as Api;
    show();
    expect(await screen.findByText("No employers are waiting")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Rejected" }));
    expect(await screen.findByText("No rejected employers")).toBeInTheDocument();
  });

  it("says when it stopped reading at the cap", async () => {
    const real = await adminApi();
    const { items } = await real.listApprovals("pending");
    holder.api = { listApprovals: () => Promise.resolve({ items, capped: true }) } as unknown as Api;
    show();
    expect(await screen.findByText(/Showing the first 4/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: /Waiting/ })).toHaveTextContent("4+");
  });
});

describe("approvals: the company details", () => {
  it("opens an employer's details: contact, company, website link and the full description", async () => {
    holder.api = await adminApi();
    show();
    await userEvent.click(await screen.findByRole("button", { name: /Kamau & Sons/ }));
    const detail = screen.getByRole("article");
    expect(within(detail).getByRole("heading", { level: 2 })).toHaveTextContent("Kamau & Sons Hardware");
    expect(within(detail).getByText("Peter Kamau")).toBeInTheDocument();
    expect(within(detail).getByRole("link", { name: "peter@kamau-hardware.lily.test" })).toHaveAttribute("href", "mailto:peter@kamau-hardware.lily.test");
    expect(within(detail).getByRole("link", { name: "+254 722 000 021" })).toHaveAttribute("href", "tel:+254722000021");
    expect(within(detail).getByText("Nakuru")).toBeInTheDocument();
    const site = within(detail).getByRole("link", { name: /kamau-hardware\.example\.com/ });
    expect(site).toHaveAttribute("href", "https://kamau-hardware.example.com");
    expect(site).toHaveAttribute("rel", expect.stringContaining("noopener"));
    expect(within(detail).getByText(/Family hardware/)).toBeInTheDocument();
    expect(rowNamed("Kamau")).toHaveAttribute("aria-current", "true");
  });

  it("says Not provided for what an employer left blank", async () => {
    holder.api = await adminApi();
    show();
    await userEvent.click(await screen.findByRole("button", { name: /Company name not given/ }));
    expect(within(screen.getByRole("article")).getAllByText("Not provided").length).toBeGreaterThanOrEqual(5);
  });

  it("a very long company name wraps in the details and the list keeps one line", async () => {
    holder.api = await adminApi();
    show();
    await userEvent.click(await screen.findByRole("button", { name: /Nyali Coastal/ }));
    expect(screen.getByRole("heading", { level: 2, name: /Nyali Coastal/ }).className).toContain("overflow-wrap:anywhere");
  });

  it("on a phone there is a Back button to the list; the employer stays in the list", async () => {
    holder.api = await adminApi();
    show();
    await userEvent.click(await screen.findByRole("button", { name: /Savannah/ }));
    await userEvent.click(screen.getByRole("button", { name: /All employers/ }));
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    await waitFor(() => expect(rowNamed("Savannah")).toHaveFocus());
  });

  it("a link to an employer who is not in this list says so instead of showing nothing", async () => {
    holder.api = await adminApi();
    show("00000000-0000-4000-8000-000000000002"); // the approved demo employer, on the Waiting tab
    expect(await screen.findByText("That employer isn’t in this list")).toBeInTheDocument();
  });
});

describe("approvals: approve", () => {
  it("asks first, with focus on the confirm button; Cancel changes nothing and returns focus", async () => {
    holder.api = await adminApi();
    const approve = vi.spyOn(holder.api, "approveEmployer");
    show();
    await userEvent.click(await screen.findByRole("button", { name: /Savannah/ }));
    await userEvent.click(screen.getByRole("button", { name: "Approve…" }));
    const group = screen.getByRole("group", { name: "Approve Savannah Logistics Ltd?" });
    expect(within(group).getByRole("button", { name: "Yes, approve" })).toHaveFocus();
    await userEvent.click(within(group).getByRole("button", { name: "Cancel" }));
    expect(approve).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("button", { name: "Approve…" })).toHaveFocus());
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
  });

  it("Escape closes the confirm step", async () => {
    holder.api = await adminApi();
    show();
    await userEvent.click(await screen.findByRole("button", { name: /Savannah/ }));
    await userEvent.click(screen.getByRole("button", { name: "Approve…" }));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("group", { name: /Approve/ })).not.toBeInTheDocument();
  });

  it("one confirmed click approves: toast, the list updates at once, and the server has it", async () => {
    holder.api = await adminApi();
    show();
    await userEvent.click(await screen.findByRole("button", { name: /Savannah/ }));
    await userEvent.click(screen.getByRole("button", { name: "Approve…" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, approve" }));

    expect(await screen.findByText("Savannah Logistics Ltd was approved.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("button", { name: /Savannah/ })).not.toBeInTheDocument());
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.queryByRole("article")).not.toBeInTheDocument(); // phone: back to the list

    const approved = await holder.api.listApprovals("approved");
    expect(approved.items.map((a) => a.company.company_name)).toContain("Savannah Logistics Ltd");
    await userEvent.click(screen.getByRole("button", { name: "Approved" }));
    expect(await screen.findByRole("button", { name: /Savannah/ })).toBeInTheDocument();
  });

  it("on a wide screen it carries on with the next employer", async () => {
    desktop = true;
    holder.api = await adminApi();
    show();
    await userEvent.click(await screen.findByRole("button", { name: /Nyali Coastal/ }));
    await userEvent.click(screen.getByRole("button", { name: "Approve…" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, approve" }));
    // The next row after Nyali in the list is Savannah.
    expect(await screen.findByRole("heading", { level: 2, name: "Savannah Logistics Ltd" })).toBeInTheDocument();
  });

  it("when somebody else decided first, the server's message shows in a toast and the lists are read again", async () => {
    holder.api = await adminApi();
    show();
    await userEvent.click(await screen.findByRole("button", { name: /Kamau/ }));
    // Somebody else approves them first.
    const target = (await holder.api.listApprovals("pending")).items.find((a) => a.company.company_name.startsWith("Kamau"))!;
    await holder.api.approveEmployer(target.user_id);
    await userEvent.click(screen.getByRole("button", { name: "Approve…" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, approve" }));
    expect(await screen.findByText("This employer is already approved.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("button", { name: /Kamau/ })).not.toBeInTheDocument());
  });

  it("a network failure shows a plain message and the confirm step stays open to retry", async () => {
    const real = await adminApi();
    holder.api = { ...real, approveEmployer: () => Promise.reject(new Error("offline")) } as unknown as Api;
    show();
    await userEvent.click(await screen.findByRole("button", { name: /Kamau/ }));
    await userEvent.click(screen.getByRole("button", { name: "Approve…" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, approve" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That did not work. Please try again.");
    expect(screen.getByRole("button", { name: "Yes, approve" })).toBeEnabled();
  });
});

describe("approvals: reject", () => {
  it("needs a reason: an empty box shows an error, focuses the box and sends nothing", async () => {
    holder.api = await adminApi();
    const reject = vi.spyOn(holder.api, "rejectEmployer");
    show();
    await userEvent.click(await screen.findByRole("button", { name: /Savannah/ }));
    await userEvent.click(screen.getByRole("button", { name: "Reject…" }));
    const box = screen.getByRole("textbox", { name: "Reason for rejecting" });
    expect(box).toHaveFocus();
    await userEvent.type(box, "   ");
    await userEvent.click(screen.getByRole("button", { name: "Reject employer" }));
    expect(await screen.findByText("Give a reason before rejecting.")).toBeInTheDocument();
    expect(box).toHaveAttribute("aria-invalid", "true");
    expect(box).toHaveFocus();
    expect(reject).not.toHaveBeenCalled();
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
  });

  it("sends the trimmed reason to the API, toasts, and the employer moves to Rejected with the reason shown", async () => {
    holder.api = await adminApi();
    const reject = vi.spyOn(holder.api, "rejectEmployer");
    show();
    await userEvent.click(await screen.findByRole("button", { name: /Savannah/ }));
    await userEvent.click(screen.getByRole("button", { name: "Reject…" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Reason for rejecting" }), "  We could not verify this business.  ");
    await userEvent.click(screen.getByRole("button", { name: "Reject employer" }));

    expect(await screen.findByText("Savannah Logistics Ltd was rejected.")).toBeInTheDocument();
    expect(reject).toHaveBeenCalledWith(expect.any(String), "We could not verify this business.");
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(3));

    await userEvent.click(screen.getByRole("button", { name: "Rejected" }));
    await userEvent.click(await screen.findByRole("button", { name: /Savannah/ }));
    expect(screen.getByText("We could not verify this business.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: /^Rejected on / })).toBeInTheDocument();
  });

  it("counts the characters and stops at 500", async () => {
    holder.api = await adminApi();
    show();
    await userEvent.click(await screen.findByRole("button", { name: /Savannah/ }));
    await userEvent.click(screen.getByRole("button", { name: "Reject…" }));
    const box = screen.getByRole("textbox", { name: "Reason for rejecting" });
    expect(box).toHaveAttribute("maxlength", "500");
    await userEvent.type(box, "abc");
    expect(screen.getByText(/3 of 500 characters/)).toBeInTheDocument();
  });

  it("shows the API's own message for the reason if it refuses it", async () => {
    const real = await adminApi();
    const { ApiError } = await import("@/lib/api");
    holder.api = {
      ...real,
      rejectEmployer: () => Promise.reject(new ApiError(422, "validation_error", "Some fields are invalid.", { reason: "Use 500 characters or fewer." })),
    } as unknown as Api;
    show();
    await userEvent.click(await screen.findByRole("button", { name: /Savannah/ }));
    await userEvent.click(screen.getByRole("button", { name: "Reject…" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Reason for rejecting" }), "No.");
    await userEvent.click(screen.getByRole("button", { name: "Reject employer" }));
    expect(await screen.findByText("Use 500 characters or fewer.")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Reason for rejecting" })).toHaveValue("No.");
  });

  it("a rejected employer can be approved instead, and an approved one rejected instead", async () => {
    holder.api = await adminApi();
    show();
    await screen.findByRole("list");
    await userEvent.click(screen.getByRole("button", { name: "Rejected" }));
    await userEvent.click(await screen.findByRole("button", { name: /Dukawalla/ }));
    expect(screen.getByRole("button", { name: "Approve instead…" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Reject(…| instead)/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Approved" }));
    await userEvent.click(await screen.findByRole("button", { name: /Otieno/ }));
    expect(screen.getByRole("button", { name: "Reject instead…" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Approve(…| instead)/ })).not.toBeInTheDocument();
  });
});
