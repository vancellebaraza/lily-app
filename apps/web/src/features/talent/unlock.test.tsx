import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/Toast";
import { ApiError, createApi } from "@/lib/api/client";
import type { Api } from "@/lib/api/client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "@/lib/api/mock";

const { holder } = vi.hoisted(() => ({ holder: { api: null as unknown as Api } }));
vi.mock("@/lib/api", async (original) => {
  const actual = await original<typeof import("@/lib/api")>();
  return { ...actual, api: new Proxy({}, { get: (_target, key) => Reflect.get(holder.api, key) }) as Api };
});
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("from=skills%3Dpython") }));

import { CandidatePage } from "./CandidatePage";
import { WAIT_LIMIT_MS } from "./UnlockFlow";

const PHONE = "0712 345 67";
let candidateId = "";

/** A fake server whose clock is the fake-timer clock, so "three seconds later" is one line. */
async function setup(extra: Partial<Api> = {}) {
  const store = createMemoryStore();
  const api = createApi(createMockFetch(store, () => Date.now()));
  await api.login({ email: "employer@lily.test", password: DEMO_PASSWORD });
  candidateId = (await api.searchCandidates({ skills: ["excel"] })).items[0].candidate_id;
  holder.api = { ...api, ...extra } as Api;
  return { api, store };
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <CandidatePage id={candidateId} />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { ...view, client };
}

const user = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/** Walks from the locked page to the confirm step with a phone ending in `last`. */
async function toConfirm(last: string) {
  const u = user();
  await u.click(await screen.findByRole("button", { name: /Unlock for KES 500/ }));
  await u.type(screen.getByLabelText("M-Pesa phone number"), `${PHONE}${last}`);
  await u.click(screen.getByRole("button", { name: "Continue" }));
  return u;
}
async function pay(last: string) {
  const u = await toConfirm(last);
  await u.click(await screen.findByRole("button", { name: /^Pay KES 500/ }));
  return u;
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: Date.UTC(2026, 10, 8, 9, 0, 0) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("candidate page, locked", () => {
  it("shows the profile and a locked panel, and no email or phone anywhere", async () => {
    await setup();
    const { container } = show();
    expect(await screen.findByRole("heading", { level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Contact details are locked" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Skills" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Work experience" })).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/@mail\.lily\.test|2547111001|0711 1001/);
    expect(screen.queryByRole("link", { name: /@/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "← Back to results" })).toHaveAttribute("href", "/employer/talent?skills=python");
  });

  it("ignores a stray email or phone if one ever arrived with the profile", async () => {
    const { api } = await setup();
    const real = await api.getCandidate(candidateId);
    holder.api = { ...holder.api, getCandidate: async () => ({ ...real, email: "leak@example.com", phone: "254799999999", unlocked: false }) } as Api;
    const { container } = show();
    await screen.findByRole("heading", { name: "Contact details are locked" });
    expect(container.textContent).not.toMatch(/leak@example\.com|254799999999/);
  });

  it("shows an error with a retry when the candidate cannot load, and a plain message for a missing one", async () => {
    await setup({ getCandidate: vi.fn().mockRejectedValue(new ApiError(500, "network_error", "x")) });
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t load this candidate");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    cleanup();
    await setup({ getCandidate: vi.fn().mockRejectedValue(new ApiError(404, "not_found", "x")) });
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("This candidate isn’t available");
  });
});

describe("unlock: before paying", () => {
  it("shows the price from the API, asks for a phone, and checks the number", async () => {
    await setup();
    show();
    const u = user();
    await u.click(await screen.findByRole("button", { name: "Unlock for KES 500" }));
    await u.type(screen.getByLabelText("M-Pesa phone number"), "12345");
    await u.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText(/Enter a Kenyan M-Pesa number/)).toBeInTheDocument();
    await u.clear(screen.getByLabelText("M-Pesa phone number"));
    await u.type(screen.getByLabelText("M-Pesa phone number"), "+254 712 345 671");
    await u.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("heading", { name: "Confirm the payment" })).toBeInTheDocument();
    expect(screen.getByText("KES 500")).toBeInTheDocument();
    expect(screen.getByText("0712 345 671")).toBeInTheDocument();
    // Going back keeps the page honest: still locked, nothing started.
    await u.click(screen.getByRole("button", { name: "Change number" }));
    expect(screen.getByLabelText("M-Pesa phone number")).toBeInTheDocument();
  });

  it("when the price cannot load there is a retry and no way to pay", async () => {
    await setup({ getUnlockPrice: vi.fn().mockRejectedValue(new ApiError(500, "network_error", "x")) });
    show();
    expect(await screen.findByText(/We couldn’t load the price/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Unlock for/ })).not.toBeInTheDocument();
  });
});

describe("unlock: payment states", () => {
  it("waits for the phone, then success shows the contact at once", async () => {
    await setup();
    show();
    await pay("1");
    expect(await screen.findByRole("heading", { name: "Check your phone" })).toBeInTheDocument();
    expect(screen.getByText(/Enter your PIN to pay/)).toBeInTheDocument();
    await wait(5000);
    expect(await screen.findByRole("heading", { name: "Contact details" })).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: /@mail\.lily\.test/ })).toHaveAttribute("href", expect.stringMatching(/^mailto:/));
    expect(screen.getByRole("link", { name: /^0711 100/ })).toHaveAttribute("href", expect.stringMatching(/^tel:\+2547111001/));
    expect(screen.queryByRole("heading", { name: "Contact details are locked" })).not.toBeInTheDocument();
  });

  it("failed: says why in plain words, makes clear nothing was charged, and lets them try again", async () => {
    await setup();
    show();
    const u = await pay("0");
    await wait(5000);
    expect(await screen.findByRole("heading", { name: "The payment didn’t go through" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("The request was cancelled on the phone. You have not been charged.");
    expect(screen.queryByRole("heading", { name: "Contact details" })).not.toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("heading", { name: "Confirm the payment" })).toBeInTheDocument();
    // The same number is kept, and a second attempt starts a new payment.
    expect(screen.getByText("0712 345 670")).toBeInTheDocument();
  });

  it("failed for not enough money has its own sentence", async () => {
    await setup();
    show();
    await pay("4");
    await wait(5000);
    expect(await screen.findByRole("alert")).toHaveTextContent("There wasn’t enough money in the M-Pesa account.");
  });

  it("needs_review: 'we are checking it', never a promise, no contact, no error styling", async () => {
    await setup();
    show();
    await pay("9");
    await wait(5000);
    const heading = await screen.findByRole("heading", { name: "Payment received, we are checking it" });
    const panel = heading.closest("section") as HTMLElement;
    expect(panel).toHaveAttribute("role", "status");
    expect(panel.textContent).toMatch(/You don’t need to pay again/);
    expect(panel.textContent).toMatch(/if the payment is confirmed/);
    expect(panel.textContent).not.toMatch(/unlocked|has been unlocked|will be unlocked/i);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Contact details" })).not.toBeInTheDocument();
  });

  it("409 while under review is shown as the same calm 'checking it' screen, not an error", async () => {
    const { api } = await setup();
    show();
    // A first payment went to review earlier (another tab).
    const first = await api.startUnlock(candidateId, "254712345679");
    await wait(4000);
    expect((await api.paymentStatus(first.payment_id)).status).toBe("needs_review");
    await pay("1");
    expect(await screen.findByRole("heading", { name: "Payment received, we are checking it" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Contact details" })).not.toBeInTheDocument();
  });

  it("409 when already unlocked just shows the contact", async () => {
    const { api } = await setup();
    show();
    await screen.findByRole("heading", { name: "Contact details are locked" });
    // Unlocked in another tab after this page loaded.
    await api.startUnlock(candidateId, "254712345671");
    await wait(4000);
    await pay("1");
    expect(await screen.findByRole("heading", { name: "Contact details" })).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: /@mail\.lily\.test/ })).toBeInTheDocument();
  });

  it("200: a payment already running is resumed and says so", async () => {
    const { api } = await setup();
    show();
    await screen.findByRole("heading", { name: "Contact details are locked" });
    await api.startUnlock(candidateId, "254712345675"); // slow one, still pending
    await pay("1");
    expect(await screen.findByText(/already waiting/)).toBeInTheDocument();
  });

  it("429 says to wait and for how long, and the employer can try again", async () => {
    await setup({ startUnlock: vi.fn().mockRejectedValue(new ApiError(429, "rate_limited", "x", {}, 120)) });
    show();
    await pay("1");
    expect(await screen.findByRole("alert")).toHaveTextContent("You’ve started a lot of payments. Please wait about 2 minutes and try again.");
    expect(screen.getByRole("button", { name: /^Pay KES 500/ })).toBeEnabled();
  });

  it("502 says M-Pesa could not be reached and that nothing was charged", async () => {
    await setup();
    show();
    await pay("8");
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t reach M-Pesa. You have not been charged.");
    expect(screen.getByRole("button", { name: /^Pay KES 500/ })).toBeEnabled();
  });

  it("a server problem on start is a plain message, not a stack of jargon", async () => {
    await setup({ startUnlock: vi.fn().mockRejectedValue(new ApiError(500, "network_error", "boom")) });
    show();
    await pay("1");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("the payment did not start");
    expect(alert).not.toHaveTextContent("boom");
  });
});

describe("unlock: waiting too long, stopping, and a late success", () => {
  it("after the limit it says it is taking long and offers keep waiting or stop", async () => {
    await setup();
    show();
    const u = await pay("5"); // answers after 150 s
    await screen.findByRole("heading", { name: "Check your phone" });
    await wait(WAIT_LIMIT_MS + 1000);
    expect(await screen.findByRole("heading", { name: "Still waiting for the payment" })).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Keep waiting" }));
    expect(screen.getByRole("heading", { name: "Check your phone" })).toBeInTheDocument();
    await wait(WAIT_LIMIT_MS);
    // The slow payment settled meanwhile (150 s), and the screen follows it.
    expect(await screen.findByRole("heading", { name: "Contact details" })).toBeInTheDocument();
  });

  it("stop waiting leaves the payment alone; reopening the candidate later shows the contact", async () => {
    const { api } = await setup();
    const first = show();
    const u = await pay("5");
    await screen.findByRole("heading", { name: "Check your phone" });
    await u.click(screen.getByRole("button", { name: "Stop waiting" }));
    expect(screen.getByRole("heading", { name: "We stopped waiting" })).toBeInTheDocument();
    expect(screen.getByText(/the contact details will show on this page/)).toBeInTheDocument();
    // "Check again" before the payment settles changes nothing.
    await u.click(screen.getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "We stopped waiting" })).toBeInTheDocument());
    // The employer leaves. The late success happens while the page is closed.
    first.unmount();
    await wait(160_000);
    expect((await api.getCandidate(candidateId)).unlocked).toBe(true);
    show();
    expect(await screen.findByRole("heading", { name: "Contact details" })).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: /@mail\.lily\.test/ })).toBeInTheDocument();
  });

  it("a late success shows up when the window gets focus again, without reopening", async () => {
    await setup();
    show();
    const u = await pay("5");
    await u.click(await screen.findByRole("button", { name: "Stop waiting" }));
    await wait(160_000);
    act(() => {
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    });
    expect(await screen.findByRole("heading", { name: "Contact details" })).toBeInTheDocument();
  });
});
