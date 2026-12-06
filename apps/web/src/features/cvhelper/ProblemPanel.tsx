"use client";

import Link from "next/link";
import { Button, buttonClass } from "@/components/ui/Button";
import type { AiProblem } from "./messages";

/** A failed AI call, said plainly, with the one thing that can be done next. */
export function ProblemPanel({
  problem,
  onRetry,
  onConsent,
}: {
  problem: AiProblem;
  onRetry: () => void;
  onConsent: () => void;
}) {
  return (
    <section role="alert" aria-labelledby="ai-problem-title" className="flex flex-col gap-3 rounded-card-lg border border-card-edge bg-card-warm p-6 shadow-card-soft">
      <h2 id="ai-problem-title" className="text-headline font-bold">
        {problem.title}
      </h2>
      <p className="text-ink-soft [overflow-wrap:anywhere]">{problem.text}</p>
      <div className="flex flex-wrap gap-3">
        {problem.canRetry ? <Button onClick={onRetry}>Try again</Button> : null}
        {problem.kind === "consent" ? <Button onClick={onConsent}>Review the terms</Button> : null}
        {problem.kind === "cv" ? (
          <Link href="/seeker/profile#cv" className={buttonClass("primary")}>
            Go to my profile
          </Link>
        ) : null}
      </div>
    </section>
  );
}
