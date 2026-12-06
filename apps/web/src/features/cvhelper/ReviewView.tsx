"use client";

import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, buttonClass } from "@/components/ui/Button";
import { api } from "@/lib/api";
import type { CvReview, SuggestionArea, SuggestionPriority } from "@/lib/api";
import { useProfile } from "@/features/profile/useProfile";
import { describeAiError } from "./messages";
import { ProblemPanel } from "./ProblemPanel";
import { Progress } from "./Progress";
import { CONSENT_KEY } from "./useCvHelper";

const AREA: Record<SuggestionArea, string> = {
  summary: "Summary",
  experience: "Work experience",
  education: "Education",
  skills: "Skills",
  language: "Wording",
  layout: "Layout",
  overall: "Overall",
};

const PRIORITY: Record<SuggestionPriority, { label: string; className: string }> = {
  high: { label: "High priority", className: "bg-danger-tint text-danger" },
  medium: { label: "Medium priority", className: "bg-attention-tint text-attention" },
  low: { label: "Low priority", className: "bg-hairline text-ink" },
};

const STEPS = ["Reading your CV", "Taking out phone numbers and emails", "Looking at each section", "Writing your suggestions"] as const;

function Suggestion({ item }: { item: CvReview["suggestions"][number] }) {
  const priority = PRIORITY[item.priority];
  return (
    <li className="flex flex-col gap-3 rounded-card-lg border border-card-edge bg-card-warm p-5 shadow-card-soft">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-pill bg-accent-tint px-3 py-1 text-small font-semibold text-accent-strong">{AREA[item.area]}</span>
        <span className={`rounded-pill px-3 py-1 text-small font-semibold ${priority.className}`}>{priority.label}</span>
      </div>
      <dl className="flex flex-col gap-2">
        <div>
          <dt className="text-small font-semibold text-ink-soft">What to improve</dt>
          <dd className="[overflow-wrap:anywhere]">{item.problem}</dd>
        </div>
        <div>
          <dt className="text-small font-semibold text-ink-soft">How to fix it</dt>
          <dd className="[overflow-wrap:anywhere]">{item.suggested_fix}</dd>
        </div>
      </dl>
    </li>
  );
}

/** "Review my CV": suggestions on the uploaded CV. Nothing is changed or saved. */
export function ReviewView() {
  const client = useQueryClient();
  const profile = useProfile();
  const run = useMutation({ mutationFn: () => api.reviewCv() });
  const noCv = profile.isSuccess && profile.data.cv === null;

  if (run.isPending) return <Progress title="Reviewing your CV" steps={STEPS} />;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-display font-semibold">Review my CV</h1>
        <p className="max-w-prose text-ink-soft">
          We read the CV you uploaded and list what could be better, most important first. Your CV and your profile are not changed.
        </p>
      </header>

      {noCv ? (
        <section className="flex flex-col gap-3 rounded-card-lg border border-card-edge bg-card-warm p-6 shadow-card-soft">
          <h2 className="text-headline font-bold">Upload your CV first</h2>
          <p className="text-ink-soft">The review reads the CV on your profile. You do not have one yet.</p>
          <Link href="/seeker/profile#cv" className={buttonClass("primary", "self-start")}>
            Add my CV
          </Link>
        </section>
      ) : run.isError ? (
        <ProblemPanel
          problem={describeAiError(run.error)}
          onRetry={() => run.mutate()}
          onConsent={() => void client.invalidateQueries({ queryKey: CONSENT_KEY })}
        />
      ) : run.isSuccess ? (
        <section aria-labelledby="results-title" className="flex flex-col gap-4">
          <h2 id="results-title" className="text-headline font-bold">
            {run.data.suggestions.length} {run.data.suggestions.length === 1 ? "suggestion" : "suggestions"}
          </h2>
          <ol className="flex flex-col gap-4">
            {run.data.suggestions.map((item, index) => (
              <Suggestion key={index} item={item} />
            ))}
          </ol>
          <p className="text-small text-ink-soft">
            {run.data.usage.remaining} of {run.data.usage.limit_per_month} reviews left this month.
          </p>
          <Button variant="secondary" className="self-start" onClick={() => run.mutate()}>
            Review again
          </Button>
        </section>
      ) : (
        <Button size="lg" className="self-start" onClick={() => run.mutate()}>
          Review my CV
        </Button>
      )}
    </div>
  );
}
