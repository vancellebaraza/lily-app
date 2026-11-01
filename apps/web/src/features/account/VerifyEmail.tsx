"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { buttonClass, Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { api, ApiError } from "@/lib/api";
import { useSession } from "@/features/auth/session";
import { useUrlToken } from "./useUrlToken";

type State = "checking" | "verified" | "invalid" | "failed";

export function VerifyEmail() {
  const { ready, token } = useUrlToken();
  const { refresh } = useSession();
  const [result, setResult] = useState<State | null>(null);
  const [attempt, setAttempt] = useState(0);
  const lastAttempt = useRef(-1);

  // One call per attempt, even though React may run this effect twice in development.
  useEffect(() => {
    if (!ready || !token || lastAttempt.current === attempt) return;
    lastAttempt.current = attempt;
    api
      .verifyEmail(token)
      .then(() => {
        setResult("verified");
        refresh();
      })
      .catch((error: unknown) => {
        setResult(error instanceof ApiError && error.status === 422 ? "invalid" : "failed");
      });
  }, [ready, token, attempt, refresh]);

  function tryAgain() {
    setResult(null);
    setAttempt((count) => count + 1);
  }

  // No token in the address means there is nothing to check.
  const state: State = ready && !token ? "invalid" : (result ?? "checking");

  return (
    <Card className="rise-in flex flex-col gap-4" aria-live="polite">
      {state === "checking" ? (
        <>
          <h1 className="text-headline font-semibold">Checking your email…</h1>
          <p className="text-ink-soft">This only takes a moment.</p>
        </>
      ) : null}

      {state === "verified" ? (
        <>
          <h1 className="text-headline font-semibold">Email verified</h1>
          <p className="text-ink-soft">Thanks. Your email address is confirmed.</p>
          <Link href="/" className={buttonClass("primary")}>
            Continue
          </Link>
        </>
      ) : null}

      {state === "invalid" ? (
        <>
          <h1 className="text-headline font-semibold">This link doesn’t work</h1>
          <p className="text-ink-soft">
            It may have expired or already been used. Log in to ask for a new one.
          </p>
          <Link href="/login" className={buttonClass("primary")}>
            Go to log in
          </Link>
        </>
      ) : null}

      {state === "failed" ? (
        <>
          <h1 className="text-headline font-semibold">We couldn’t check your email</h1>
          <p className="text-ink-soft">Something went wrong on our side. Please try again.</p>
          <Button onClick={tryAgain}>Try again</Button>
        </>
      ) : null}
    </Card>
  );
}
