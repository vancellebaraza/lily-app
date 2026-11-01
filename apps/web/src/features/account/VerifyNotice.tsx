"use client";

import { useEffect, useRef, useState } from "react";
import { useToast } from "@/components/ui/Toast";
import { api, ApiError } from "@/lib/api";

/** How long the Resend button stays off after a try. */
export const RESEND_WAIT_SECONDS = 60;

const TOO_MANY = "You asked too many times. Please wait and try again.";

/** Seconds left until `deadline` (a Date.now() value), counting down once a second. */
function useCountdown() {
  const [deadline, setDeadline] = useState<number | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);

  useEffect(() => {
    if (deadline === null) return;
    const tick = () => {
      // Worked out from the clock, not by counting ticks, so a sleeping tab catches up.
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left === 0) clearInterval(timer.current);
    };
    tick();
    timer.current = setInterval(tick, 1000);
    return () => clearInterval(timer.current);
  }, [deadline]);

  return {
    secondsLeft,
    start: (seconds: number) => {
      // The label shows the full count straight away, before the first tick.
      setSecondsLeft(seconds);
      setDeadline(Date.now() + seconds * 1000);
    },
  };
}

/**
 * Small reminder for people whose email is not verified yet. Dismissing lasts until the page
 * reloads. "Resend email" always gets the same answer from the server, so nothing here says
 * whether the address was already verified.
 */
export function VerifyNotice({ email }: { email: string }) {
  const [dismissed, setDismissed] = useState(false);
  const [sending, setSending] = useState(false);
  const toast = useToast();
  const wait = useCountdown();

  if (dismissed) return null;

  const waiting = wait.secondsLeft > 0;

  async function resend() {
    setSending(true);
    try {
      await api.resendVerification();
      toast.show("We sent a new link.", "success");
      wait.start(RESEND_WAIT_SECONDS);
    } catch (error) {
      if (error instanceof ApiError && error.code === "rate_limited") {
        toast.show(TOO_MANY, "error");
        wait.start(RESEND_WAIT_SECONDS);
      } else if (error instanceof ApiError) {
        toast.show(error.message, "error");
      } else {
        toast.show("Something went wrong. Please try again.", "error");
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="border-b border-hairline bg-accent-tint">
      <div className="mx-auto flex w-full max-w-page flex-wrap items-center gap-x-2 py-1 pr-1 pl-4 text-small">
        {/* Only this line is a live region, so the countdown on the button is not read out. */}
        <p role="status" className="min-w-0 flex-1 basis-60 py-2 break-words">
          Please verify your email. We sent a link to <span className="font-medium">{email}</span>.
        </p>
        <button
          type="button"
          onClick={() => void resend()}
          disabled={sending || waiting}
          className="min-h-touch rounded-control px-3 font-medium text-accent-strong disabled:cursor-not-allowed disabled:opacity-60"
        >
          {sending ? "Sending…" : waiting ? `Resend in ${wait.secondsLeft}s` : "Resend email"}
        </button>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          className="min-h-touch min-w-touch rounded-control font-medium text-accent-strong"
          aria-label="Dismiss email reminder"
        >
          ✕
        </button>
      </div>
    </div>
  );
}
