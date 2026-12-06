"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { TextField } from "@/components/ui/TextField";
import { useToast } from "@/components/ui/Toast";
import { api, ApiError } from "@/lib/api";
import type { Candidate, FailureCode, PaymentStatus } from "@/lib/api";
import { formatKes, normalisePhone } from "@/lib/format";
import { candidateKey, readFailure, useUnlockPrice } from "./useTalent";

/** How long the screen waits for the phone prompt before it asks whether to keep waiting. */
export const WAIT_LIMIT_MS = 90_000;
const POLL_MS = 2_000;

type Phase =
  | { kind: "idle" }
  | { kind: "phone"; error?: string }
  | { kind: "confirm"; phone: string; error?: string }
  | { kind: "starting"; phone: string }
  | { kind: "waiting"; paymentId: string; phone: string; resumed: boolean }
  | { kind: "stopped"; phone: string }
  | { kind: "review" };

/** 254712345678 as "0712 345 678". */
export const showPhone = (phone: string) => (phone.length === 12 ? `0${phone.slice(3, 6)} ${phone.slice(6, 9)} ${phone.slice(9)}` : phone);

export const FAILURE_TEXT: Record<FailureCode, string> = {
  user_cancelled: "The request was cancelled on the phone.",
  insufficient_funds: "There wasn’t enough money in the M-Pesa account.",
  timeout: "The request timed out before the PIN was entered.",
  failed: "M-Pesa could not complete the payment.",
  provider_error: "M-Pesa had a problem on its side.",
};

/** The sentence for a payment that failed. A code we do not know still gets a calm default. */
export const failureText = (code: FailureCode | null) => (code && FAILURE_TEXT[code]) || FAILURE_TEXT.failed;

/** A plain sentence for each way starting a payment can go wrong. */
export function startFailure(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 429) {
      const wait = error.retryAfter;
      const when = wait ? (wait >= 90 ? `about ${Math.ceil(wait / 60)} minutes` : `${wait} seconds`) : "a few minutes";
      return `You’ve started a lot of payments. Please wait ${when} and try again.`;
    }
    if (error.status === 502) return "We couldn’t reach M-Pesa. You have not been charged. Please try again in a moment.";
    if (error.status === 403 || error.status === 401) return "You can’t unlock candidates with this account.";
    if (error.status === 404) return "This candidate is no longer available.";
  }
  return "Something went wrong and the payment did not start. You have not been charged. Please try again.";
}

const panel = "rise-in flex flex-col gap-4 rounded-card-lg border border-card-edge bg-card-warm p-6 shadow-card-soft";

/**
 * Everything between "I want their contact details" and the contact appearing. It keeps no copy of the
 * result: when a payment succeeds it marks the candidate unlocked in the cache, and the page swaps this
 * panel for the contact card. A payment that finishes after the employer left is picked up the next time
 * the candidate is opened (the candidate is read again every time), not by this component.
 */
export function UnlockFlow({ candidate, onUnlocked }: { candidate: Candidate; onUnlocked: () => void }) {
  const id = candidate.candidate_id;
  const client = useQueryClient();
  const toast = useToast();
  const price = useUnlockPrice();
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [phoneText, setPhoneText] = useState("");
  const [slow, setSlow] = useState(false);
  const [round, setRound] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const waitingId = phase.kind === "waiting" ? phase.paymentId : null;

  // Move to the new step's heading so a screen reader hears it and the keyboard is not left on a button that went away.
  const stepKey = phase.kind;
  useEffect(() => {
    if (stepKey !== "idle") heading.current?.focus();
  }, [stepKey]);

  const status = useQuery({
    queryKey: ["talent", "payment", waitingId],
    queryFn: () => api.paymentStatus(waitingId as string),
    enabled: waitingId !== null,
    refetchInterval: (query) => (query.state.data && query.state.data.status !== "pending" ? false : POLL_MS),
    refetchIntervalInBackground: false,
    retry: false,
    gcTime: 0,
  });
  const polled: PaymentStatus | undefined = waitingId ? status.data : undefined;
  const succeeded = polled?.status === "succeeded" && polled.unlocked;

  // The screen waits a fixed time, then asks. Ending the wait never cancels the payment.
  useEffect(() => {
    if (!waitingId) return;
    const timer = window.setTimeout(() => setSlow(true), WAIT_LIMIT_MS);
    return () => {
      window.clearTimeout(timer);
      setSlow(false);
    };
  }, [waitingId, round]);

  useEffect(() => {
    if (!succeeded) return;
    client.setQueryData<Candidate>(candidateKey(id), (current) => (current ? { ...current, unlocked: true } : current));
    void client.invalidateQueries({ queryKey: candidateKey(id) });
    toast.show("Unlocked. Their contact details are now shown.", "success");
    onUnlocked();
  }, [succeeded, client, id, toast, onUnlocked]);

  const start = useMutation({
    mutationFn: (phone: string) => api.startUnlock(id, phone),
    onSuccess: (started, phone) => setPhase({ kind: "waiting", paymentId: started.payment_id, phone, resumed: started.resumed }),
    onError: async (error, phone) => {
      if (error instanceof ApiError && error.status === 409) {
        // 409 means "already unlocked" or "a payment is being checked". The candidate says which.
        try {
          const fresh = await client.fetchQuery({ queryKey: candidateKey(id), queryFn: () => api.getCandidate(id), staleTime: 0 });
          if (fresh.unlocked) {
            toast.show("You had already unlocked this candidate.", "info");
            onUnlocked();
            return;
          }
        } catch {
          /* Could not tell: treat it as under review, which makes no promise. */
        }
        setPhase({ kind: "review" });
        return;
      }
      if (error instanceof ApiError && error.status === 422 && error.fields.phone) {
        setPhase({ kind: "phone", error: error.fields.phone });
        return;
      }
      setPhase({ kind: "confirm", phone, error: startFailure(error) });
    },
  });

  const amount = price.data?.amount_kes;
  const cost = amount === undefined ? "" : formatKes(amount);

  if (phase.kind === "idle") {
    return (
      <section aria-labelledby="unlock-title" className={panel}>
        <h2 id="unlock-title" className="text-headline font-bold">
          Contact details are locked
        </h2>
        <p className="text-ink-soft">Pay once to see this candidate’s email and phone number. You keep access to them.</p>
        {price.isPending ? (
          <div role="status" aria-label="Loading the price" className="shell-skeleton h-14 w-full max-w-xs rounded-pill bg-hairline" />
        ) : price.isError ? (
          <div role="alert" className="flex flex-col gap-3">
            <p className="text-danger">{readFailure(price.error, "the price")}</p>
            <Button className="self-start" variant="secondary" onClick={() => void price.refetch()}>
              Try again
            </Button>
          </div>
        ) : (
          <Button size="lg" className="self-start" onClick={() => setPhase({ kind: "phone" })}>
            Unlock for {cost}
          </Button>
        )}
      </section>
    );
  }

  if (phase.kind === "phone") {
    const submit = () => {
      const phone = normalisePhone(phoneText);
      if (!phone) {
        setPhase({ kind: "phone", error: "Enter a Kenyan M-Pesa number, like 0712 345 678 or +254 712 345 678." });
        return;
      }
      setPhase({ kind: "confirm", phone });
    };
    return (
      <section aria-labelledby="unlock-title" className={panel}>
        <h2 id="unlock-title" ref={heading} tabIndex={-1} className="text-headline font-bold outline-none">
          Which phone will pay?
        </h2>
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          className="flex flex-col gap-4"
        >
          <TextField
            label="M-Pesa phone number"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="0712 345 678"
            value={phoneText}
            error={phase.error}
            hint="The number that has the M-Pesa account. We’ll send the request there."
            onChange={(event) => setPhoneText(event.target.value)}
          />
          <div className="flex flex-wrap gap-3">
            <Button type="submit" size="lg">
              Continue
            </Button>
            <Button variant="quiet" onClick={() => setPhase({ kind: "idle" })}>
              Back
            </Button>
          </div>
        </form>
      </section>
    );
  }

  if (phase.kind === "confirm" || phase.kind === "starting") {
    const phone = phase.phone;
    const busy = phase.kind === "starting" || start.isPending;
    return (
      <section aria-labelledby="unlock-title" className={panel}>
        <h2 id="unlock-title" ref={heading} tabIndex={-1} className="text-headline font-bold outline-none">
          Confirm the payment
        </h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
          <dt className="text-ink-soft">Amount</dt>
          <dd className="font-semibold">{cost}</dd>
          <dt className="text-ink-soft">M-Pesa number</dt>
          <dd className="font-semibold tabular-nums">{showPhone(phone)}</dd>
        </dl>
        <p className="text-ink-soft">Your phone will show an M-Pesa request. Enter your PIN there to pay. Nothing is charged until you do.</p>
        {phase.kind === "confirm" && phase.error ? (
          <p role="alert" className="text-danger">
            {phase.error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-3">
          <Button
            size="lg"
            loading={busy}
            onClick={() => {
              setPhase({ kind: "starting", phone });
              start.mutate(phone);
            }}
          >
            Pay {cost}
          </Button>
          <Button variant="quiet" disabled={busy} onClick={() => setPhase({ kind: "phone" })}>
            Change number
          </Button>
        </div>
      </section>
    );
  }

  if (phase.kind === "review") {
    return (
      <section aria-labelledby="unlock-title" role="status" className={panel}>
        <h2 id="unlock-title" ref={heading} tabIndex={-1} className="text-headline font-bold outline-none">
          Payment received, we are checking it
        </h2>
        <p className="text-ink-soft">
          A payment for this candidate needs a quick check before we can say it went through. You don’t need to pay again. Come back to this page later and we’ll show the contact details if the payment is confirmed.
        </p>
      </section>
    );
  }

  if (phase.kind === "stopped") {
    return (
      <section aria-labelledby="unlock-title" role="status" className={panel}>
        <h2 id="unlock-title" ref={heading} tabIndex={-1} className="text-headline font-bold outline-none">
          We stopped waiting
        </h2>
        <p className="text-ink-soft">
          If you did enter your PIN, the payment may still go through. When it does, the contact details will show on this page. You can check now, or start again.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button
            variant="secondary"
            onClick={() => {
              void client.invalidateQueries({ queryKey: candidateKey(id) });
              toast.show("Checked. Nothing has come through yet.", "info");
            }}
          >
            Check again
          </Button>
          <Button variant="quiet" onClick={() => setPhase({ kind: "confirm", phone: phase.phone })}>
            Start again
          </Button>
        </div>
      </section>
    );
  }

  // Waiting for the phone, or the answer is in.
  const result = polled && polled.status !== "pending" ? polled : null;
  if (result?.status === "needs_review") {
    return (
      <section aria-labelledby="unlock-title" role="status" className={panel}>
        <h2 id="unlock-title" ref={heading} tabIndex={-1} className="text-headline font-bold outline-none">
          Payment received, we are checking it
        </h2>
        <p className="text-ink-soft">
          The money reached us, but we need to check it before we can say it went through. You don’t need to pay again. Come back to this page later and we’ll show the contact details if the payment is confirmed.
        </p>
      </section>
    );
  }
  if (result?.status === "failed" || result?.status === "expired") {
    const expired = result.status === "expired";
    return (
      <section aria-labelledby="unlock-title" className={panel}>
        <h2 id="unlock-title" ref={heading} tabIndex={-1} className="text-headline font-bold outline-none">
          The payment didn’t go through
        </h2>
        <p role="alert" className="text-ink-soft">
          {expired ? "The request ran out of time before it was paid." : failureText(result.failure_code)} You have not been charged.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button size="lg" onClick={() => setPhase({ kind: "confirm", phone: phase.phone })}>
            Try again
          </Button>
          <Button variant="quiet" onClick={() => setPhase({ kind: "phone" })}>
            Use another number
          </Button>
        </div>
      </section>
    );
  }
  if (succeeded) {
    return (
      <section aria-labelledby="unlock-title" role="status" className={panel}>
        <h2 id="unlock-title" className="text-headline font-bold">
          Paid. Opening the contact details…
        </h2>
      </section>
    );
  }

  return (
    <section aria-labelledby="unlock-title" className={panel}>
      <h2 id="unlock-title" ref={heading} tabIndex={-1} className="text-headline font-bold outline-none">
        {slow ? "Still waiting for the payment" : "Check your phone"}
      </h2>
      <div role="status" className="flex flex-col gap-2 text-ink-soft">
        {phase.kind === "waiting" && phase.resumed ? (
          <p>A payment for this candidate is already waiting. Enter your PIN on the phone that got the request.</p>
        ) : (
          <p>
            We sent an M-Pesa request for {cost} to <span className="font-semibold tabular-nums text-ink">{phase.kind === "waiting" ? showPhone(phase.phone) : ""}</span>. Enter your PIN to pay.
          </p>
        )}
        {slow ? <p>This is taking longer than usual. The prompt may have been missed or the network is slow.</p> : <p>This page updates by itself.</p>}
        {status.isError ? <p>We couldn’t check just now. We’ll keep trying.</p> : null}
      </div>
      <div className="flex flex-wrap gap-3">
        {slow ? (
          <Button variant="secondary" onClick={() => setRound((n) => n + 1)}>
            Keep waiting
          </Button>
        ) : null}
        <Button variant="quiet" onClick={() => setPhase({ kind: "stopped", phone: phase.kind === "waiting" ? phase.phone : "" })}>
          Stop waiting
        </Button>
      </div>
    </section>
  );
}
