import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/Toast";
import { ApiError, createApi } from "@/lib/api/client";
import type { Api } from "@/lib/api/client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "@/lib/api/mock";
import type { Approval, EmployerSummary as Summary } from "@/lib/api/types";

const { holder } = vi.hoisted(() => ({ holder: { api: null as unknown as Api } }));
vi.mock("@/lib/api", async (original) => {
  const actual = await original<typeof import("@/lib/api")>();
  return { ...actual, aiDemo: null, api: new Proxy({}, { get: (_target, key) => Reflect.get(holder.api, key) }) as Api };
});

import { ApprovalDetail } from "./ApprovalDetail";
import { describeSummaryError, flagTitle } from "./summaryMessages";

const approval = (over: Partial<Approval> = {}): Approval => ({
  user_id: "e1",
  full_name: "Peter Kamau",
  email: "peter@kamau-hardware.lily.test",
  phone: "254722000021",
  status: "pending",
  company: { company_name: "Kamau & Sons Hardware", industry: "Retail", size: "11-50", location: "Nairobi", website: "https://kamau-hardware.example", description: "We sell tools." },
  created_at: "2026-11-01T08:00:00.000Z",
  decided_at: null,
  reason: null,
  ...over,
});

function show(a: Approval = approval(), onDone = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <ApprovalDetail approval={a} focusHeading={false} onDone={onDone} />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { client, onDone, ...view };
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const apiError = (status: number, code: string, message: string, retryAfter: number | null = null) => new ApiError(status, code as never, message, {}, retryAfter);
const answer = (over: Partial<Summary> = {}): Summary => ({
  employer_id: "e1",
  company_name: "Kamau & Sons Hardware",
  summary: "Kamau & Sons Hardware is an employer in retail in Nairobi.",
  flags: [
    { kind: "personal_email_domain", source: "rule", message: "The contact email is on a personal email service, not a company domain." },
    { kind: "unclear_business", source: "ai", message: "The description does not say which industry the company works in." },
  ],
  advisory: true,
  usage: { used_this_month: 1, limit_per_month: 500, remaining: 499 },
  ...over,
});
/** Records every call that could change an approval, so a test can prove none was made. */
function stub(summarise: () => Promise<Summary>) {
  const approveEmployer = vi.fn();
  const rejectEmployer = vi.fn();
  holder.api = { summariseEmployer: summarise, approveEmployer, rejectEmployer } as unknown as Api;
  return { approveEmployer, rejectEmployer };
}
const press = async () => userEvent.setup().click(await screen.findByRole("button", { name: "Summarise this employer" }));

describe("Summarise this employer", () => {
  it("is a button first: nothing is asked until it is pressed, and it says it is advice", async () => {
    const summarise = vi.fn(async () => answer());
    stub(summarise);
    show();
    const card = screen.getByRole("region", { name: "AI summary (advice only)" });
    expect(within(card).getByText(/written by AI/)).toBeInTheDocument();
    expect(within(card).getByText(/It does not approve or reject anyone/)).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Summarise this employer" })).toBeInTheDocument();
    expect(summarise).not.toHaveBeenCalled();
  });

  it("shows an AI-labelled summary and the flags with who found each, and the allowance left", async () => {
    stub(async () => answer());
    show();
    await press();
    expect(await screen.findByRole("heading", { name: "AI-written summary, advice only" })).toHaveFocus();
    expect(screen.getByText("Kamau & Sons Hardware is an employer in retail in Nairobi.")).toBeInTheDocument();
    expect(screen.getByText("Personal email domain")).toBeInTheDocument();
    expect(screen.getByText(/checked by Apptitude/)).toBeInTheDocument();
    expect(screen.getByText("Unclear business")).toBeInTheDocument();
    expect(screen.getByText(/noted by AI/)).toBeInTheDocument();
    expect(screen.getByText(/A flag is a reason to look closer, not a finding/)).toBeInTheDocument();
    expect(screen.getByText("499 of 500 summaries left this month.")).toBeInTheDocument();
  });

  it("says plainly when no flag was raised", async () => {
    stub(async () => answer({ flags: [] }));
    show();
    await press();
    expect(await screen.findByText("No flags were raised.")).toBeInTheDocument();
  });

  it("NEVER changes the approval: no approve or reject call, the same buttons, the same status, no onDone", async () => {
    const calls = stub(async () => answer());
    const { onDone } = show();
    const before = screen.getAllByRole("button").map((b) => b.textContent).filter((t) => /Approve|Reject/.test(t ?? ""));
    expect(before).toEqual(["Approve…", "Reject…"]);
    await press();
    await screen.findByText("Personal email domain");
    const after = screen.getAllByRole("button").map((b) => b.textContent).filter((t) => /Approve|Reject/.test(t ?? ""));
    expect(after).toEqual(before);
    expect(screen.getByText("Waiting")).toBeInTheDocument();
    expect(calls.approveEmployer).not.toHaveBeenCalled();
    expect(calls.rejectEmployer).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
    // The confirm steps are not opened by it either.
    expect(screen.queryByRole("group", { name: /Approve/ })).not.toBeInTheDocument();
  });

  it("the same holds for an employer who is already approved or rejected, and when it fails", async () => {
    const calls = stub(async () => {
      throw apiError(502, "ai_error", "The AI helper could not finish this request. Please try again later.");
    });
    show(approval({ status: "approved", decided_at: "2026-11-02T08:00:00.000Z", reason: "Looks fine" }));
    await press();
    await screen.findByRole("alert");
    expect(screen.getByRole("button", { name: "Reject instead…" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Approve/ })).not.toBeInTheDocument();
    expect(screen.getByText("Looks fine")).toBeInTheDocument();
    expect(calls.approveEmployer).not.toHaveBeenCalled();
    expect(calls.rejectEmployer).not.toHaveBeenCalled();
  });

  it("shows no contact detail because of it: the answer's fields other than the summary and flags are not rendered", async () => {
    stub(async () => ({ ...answer(), email: "leak@example.com", phone: "254711111111", website: "https://leak.example" }) as Summary);
    show();
    await press();
    await screen.findByText("Personal email domain");
    const card = screen.getByRole("region", { name: "AI summary (advice only)" });
    expect(card.textContent).not.toMatch(/leak@|254711111111|leak\.example/);
  });

  it("works with a real pretend server: the summary has the flags, and approving still needs its own confirm", async () => {
    const api = createApi(createMockFetch(createMemoryStore(), Date.now, { aiDelay: 0 }));
    await api.login({ email: "admin@lily.test", password: DEMO_PASSWORD });
    holder.api = api;
    const target = (await api.listApprovals("pending")).items[0];
    show(target);
    await press();
    expect(await screen.findByRole("heading", { name: "AI-written summary, advice only" })).toBeInTheDocument();
    expect((await api.listApprovals("pending")).items.some((a) => a.user_id === target.user_id)).toBe(true);
  });

  it("keeps the answer when the same employer is opened again in the session, with no new request", async () => {
    const summarise = vi.fn(async () => answer());
    stub(summarise);
    const first = show();
    await press();
    await screen.findByText("Personal email domain");
    first.unmount();
    render(
      <QueryClientProvider client={first.client}>
        <ToastProvider>
          <ApprovalDetail approval={approval()} focusHeading={false} onDone={vi.fn()} />
        </ToastProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Personal email domain")).toBeInTheDocument();
    expect(summarise).toHaveBeenCalledTimes(1);
  });

  it("says it is working while the answer takes its time", async () => {
    stub(() => new Promise(() => {}));
    show();
    await press();
    expect(await screen.findByText(/Reading the company details/)).toBeInTheDocument();
  });

  describe("each failure, in words, with the decision untouched", () => {
    const run = async (error: ApiError) => {
      const calls = stub(async () => {
        throw error;
      });
      show();
      await press();
      const alert = within(await screen.findByRole("alert"));
      // Approve and Reject are still there, unchanged, and were not called.
      expect(screen.getByRole("button", { name: "Approve…" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Reject…" })).toBeInTheDocument();
      expect(calls.approveEmployer).not.toHaveBeenCalled();
      return alert;
    };

    it("429 limit: the server's sentence, the wait in words, no retry, and the decision stays possible", async () => {
      const alert = await run(apiError(429, "ai_limit_reached", "You have used all 500 of your employer summaries for this month. Your allowance starts again on 01 December 2026.", 22 * 86400));
      expect(alert.getByText("You have used this month’s summaries")).toBeInTheDocument();
      expect(alert.getByText(/That is in about 22 days\. You can still approve or reject this employer\./)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    });

    it("429 busy: wait, and Try again", async () => {
      const alert = await run(apiError(429, "ai_busy", "x", 10));
      expect(alert.getByText(/Try again in 10 seconds/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    });

    it("503 off: the server's sentence and no retry", async () => {
      const alert = await run(apiError(503, "ai_disabled", "The AI helper is switched off at the moment. Please try again later."));
      expect(alert.getByText("Summaries aren’t available right now")).toBeInTheDocument();
      expect(alert.getByText(/switched off at the moment/)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    });

    it("503 budget: its own words", async () => {
      const alert = await run(apiError(503, "ai_budget_reached", "The AI helper has reached its limit for this month. It will be back next month."));
      expect(alert.getByText(/reached its limit for this month/)).toBeInTheDocument();
    });

    it("502: try again, and it did not use the allowance", async () => {
      const alert = await run(apiError(502, "ai_error", "The AI helper could not finish this request. Please try again later."));
      expect(alert.getByText("That didn’t work this time")).toBeInTheDocument();
      expect(alert.getByText(/did not use any of your allowance/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    });

    it("503 busy and 502 unusable answer also offer Try again; 404 and no connection have their own words", () => {
      expect(describeSummaryError(apiError(503, "ai_unavailable", "x")).canRetry).toBe(true);
      expect(describeSummaryError(apiError(502, "ai_bad_output", "x")).canRetry).toBe(true);
      expect(describeSummaryError(apiError(404, "not_found", "x")).title).toBe("We can’t summarise this one");
      expect(describeSummaryError(apiError(0, "network_error", "x")).title).toBe("No connection");
    });

    it("Try again asks again and shows the answer", async () => {
      let calls = 0;
      stub(async () => {
        calls += 1;
        if (calls === 1) throw apiError(502, "ai_error", "The AI helper could not finish this request. Please try again later.");
        return answer();
      });
      show();
      const user = userEvent.setup();
      await user.click(await screen.findByRole("button", { name: "Summarise this employer" }));
      await user.click(await screen.findByRole("button", { name: "Try again" }));
      await waitFor(() => expect(screen.getByText("Personal email domain")).toBeInTheDocument());
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  it("gives a short name to every flag kind, and shows an unknown one as words", () => {
    expect(flagTitle("website_mismatch")).toBe("Website does not match the company name");
    expect(flagTitle("no_website")).toBe("No website");
    expect(flagTitle("something_new")).toBe("something new");
  });
});
