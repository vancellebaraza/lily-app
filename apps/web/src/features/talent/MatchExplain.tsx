"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { DemoControls } from "@/features/cvhelper/DemoControls";
import { useJob } from "@/features/jobs/useJobs";
import { aiDemo, api } from "@/lib/api";
import type { MatchExplanation } from "@/lib/api";
import { describeMatchError } from "./matchMessages";

const section = "flex flex-col gap-4 rounded-card-lg border border-card-edge bg-card-warm p-6 shadow-card-soft";

export const matchKey = (candidateId: string, jobId: string) => ["talent", "match", candidateId, jobId] as const;

function Points({ title, items, empty }: { title: string; items: string[]; empty: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h4 className="font-semibold">{title}</h4>
      {items.length === 0 ? (
        <p className="text-small text-ink-soft">{empty}</p>
      ) : (
        <ul className="flex list-disc flex-col gap-1 pl-5 marker:text-ink-soft/60 [overflow-wrap:anywhere]">
          {items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * "Explain this match", for a candidate seen in the context of one of the employer's jobs. The rule-based
 * reasons are always shown. The AI summary only when the answer says it is available; when it is not, one
 * quiet line says so. The AI never changes the score or the order, and this says so next to its text.
 * Nothing here asks for or shows contact details.
 */
export function MatchExplain({ candidateId, jobId }: { candidateId: string; jobId: string }) {
  const job = useJob(jobId);
  // Asked on a press only, never on load: it can take seconds and an answer may use the month's allowance.
  const match = useQuery<MatchExplanation>({
    queryKey: matchKey(candidateId, jobId),
    queryFn: () => api.explainMatch(candidateId, jobId),
    enabled: false,
    staleTime: Infinity,
    gcTime: 10 * 60_000,
    retry: false,
  });
  const [asked, setAsked] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const data = match.data;

  useEffect(() => {
    // Move focus to the answer when the press produced it, not when an earlier one is shown again.
    if (asked && data) heading.current?.focus();
  }, [asked, data]);

  // A job that is not the employer's own (or is gone) cannot be explained, so the card is left out.
  if (job.isPending || job.isError || !job.data) return null;

  const problem = match.isError ? describeMatchError(match.error) : null;
  const loading = match.isFetching;
  const ask = () => {
    setAsked(true);
    void match.refetch();
  };

  return (
    <section aria-labelledby="match-title" className={section}>
      <div className="flex flex-col gap-1">
        <h2 id="match-title" className="text-headline font-bold [overflow-wrap:anywhere]">
          Fit for “{job.data.title}”
        </h2>
        <p className="text-small text-ink-soft">See, in plain sentences, how this profile lines up with the job.</p>
      </div>

      {data ? (
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-3">
            <h3 ref={heading} tabIndex={-1} className="font-bold outline-offset-4">
              Why they fit this job
            </h3>
            <p className="text-small text-ink-soft">Worked out from the profile and the job. Not written by AI.</p>
            <Points title="In their favour" items={data.why.strengths} empty="Nothing on the profile lines up with the job yet." />
            <Points title="To check" items={data.why.gaps} empty="Nothing stands out as missing." />
          </div>

          {data.ai_summary_available && data.summary ? (
            <div className="flex flex-col gap-3 rounded-control border border-line p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center rounded-pill bg-accent-tint px-2.5 py-0.5 text-[0.8125rem] font-semibold text-accent-strong">AI</span>
                <h3 className="font-bold">AI-written summary</h3>
              </div>
              <p className="text-small text-ink-soft">Written by AI from the profile and the job. Check it against the profile. It does not change the match score or the order of results.</p>
              <p className="whitespace-pre-line [overflow-wrap:anywhere]">{data.summary.text}</p>
              {data.summary.strongest_points.length > 0 ? <Points title="Strongest points" items={data.summary.strongest_points} empty="" /> : null}
              {data.summary.gaps.length > 0 ? <Points title="Gaps" items={data.summary.gaps} empty="" /> : null}
              <p className="text-small text-ink-soft">
                {data.cached
                  ? "Shown from an earlier request. It did not use any of your allowance."
                  : data.usage
                    ? `${data.usage.remaining} of ${data.usage.limit_per_month} summaries left this month.`
                    : ""}
              </p>
            </div>
          ) : (
            <p className="text-small text-ink-soft">An AI summary is not available for this candidate.</p>
          )}
        </div>
      ) : null}

      {problem ? (
        <div role="alert" className="flex flex-col gap-1 rounded-control border-2 border-attention bg-attention-tint p-4">
          <p className="font-semibold">{problem.title}</p>
          <p className="text-small [overflow-wrap:anywhere]">{problem.text}</p>
        </div>
      ) : null}

      {loading ? (
        <p role="status" className="text-small text-ink-soft">
          Reading the profile against the job. This can take a few seconds…
        </p>
      ) : null}

      {data ? null : (
        <Button variant="secondary" className="self-start" loading={loading} onClick={ask}>
          {problem?.canRetry ? "Try again" : "Explain this match"}
        </Button>
      )}

      {aiDemo ? (
        <DemoControls
          demo={aiDemo}
          modes={["", "limit", "busy", "disabled", "budget", "unavailable", "error", "bad_output"]}
          hint={<p className="text-ink-soft">Mock mode: this changes what “Explain this match” answers. The candidate called “Delivery rider and logistics coordinator” has not agreed to AI summaries, so they show the unavailable case.</p>}
        />
      ) : null}
    </section>
  );
}
