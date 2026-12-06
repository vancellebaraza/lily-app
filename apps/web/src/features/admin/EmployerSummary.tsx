"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { DemoControls } from "@/features/cvhelper/DemoControls";
import { aiDemo, api } from "@/lib/api";
import type { EmployerSummary as Summary } from "@/lib/api";
import { describeSummaryError, flagTitle } from "./summaryMessages";

export const summaryKey = (employerId: string) => ["admin", "employer-summary", employerId] as const;

/**
 * "Summarise this employer": a short AI-written note and the flags, for the admin to read. It is advice and
 * says so. It reads nothing from the decision and writes nothing to it: no prop here can approve, reject or
 * change the buttons above, and it shows no contact detail of the employer. Asked on a press only, because
 * every answer counts against the admin's monthly allowance.
 */
export function EmployerSummary({ employerId }: { employerId: string }) {
  const summary = useQuery<Summary>({
    queryKey: summaryKey(employerId),
    queryFn: () => api.summariseEmployer(employerId),
    enabled: false,
    staleTime: Infinity,
    gcTime: 10 * 60_000,
    retry: false,
  });
  const [asked, setAsked] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const data = summary.data;
  const problem = summary.isError ? describeSummaryError(summary.error) : null;
  const loading = summary.isFetching;

  useEffect(() => {
    if (asked && data) heading.current?.focus();
  }, [asked, data]);

  return (
    <section aria-labelledby="ai-title" className="flex flex-col gap-4 rounded-card-lg border border-dashed border-line p-4">
      <div className="flex flex-col gap-1">
        <h3 id="ai-title" className="text-small font-semibold tracking-wider text-ink-soft uppercase">
          AI summary (advice only)
        </h3>
        <p className="text-small text-ink-soft">A quick read of the company details. It is written by AI and checked by simple rules. It does not approve or reject anyone. The decision is yours.</p>
      </div>

      {data ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2 rounded-control bg-canvas p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center rounded-pill bg-accent-tint px-2.5 py-0.5 text-[0.8125rem] font-semibold text-accent-strong">AI</span>
              <h4 ref={heading} tabIndex={-1} className="font-semibold outline-none">
                AI-written summary, advice only
              </h4>
            </div>
            <p dir="auto" className="whitespace-pre-line [overflow-wrap:anywhere]">
              {data.summary}
            </p>
          </div>

          <div className="flex flex-col gap-2">
            <h4 className="font-semibold">Flags</h4>
            {data.flags.length === 0 ? (
              <p className="text-ink-soft">No flags were raised.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {data.flags.map((flag) => (
                  <li key={`${flag.kind}-${flag.source}`} className="flex flex-col gap-0.5 rounded-control border border-admin-warn bg-admin-warn-tint px-4 py-3">
                    <p className="font-semibold">
                      {flagTitle(flag.kind)} <span className="text-small font-normal text-ink-soft">· {flag.source === "rule" ? "checked by Apptitude" : "noted by AI"}</span>
                    </p>
                    <p dir="auto" className="text-small [overflow-wrap:anywhere]">
                      {flag.message}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-small text-ink-soft">A flag is a reason to look closer, not a finding. Check it yourself before you decide.</p>
          </div>
          <p className="text-small text-ink-soft">
            {data.usage.remaining} of {data.usage.limit_per_month} summaries left this month.
          </p>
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
          Reading the company details. This can take a few seconds…
        </p>
      ) : null}

      {data ? null : (
        <Button
          variant="secondary"
          className="self-start"
          loading={loading}
          onClick={() => {
            setAsked(true);
            void summary.refetch();
          }}
        >
          {problem?.canRetry ? "Try again" : "Summarise this employer"}
        </Button>
      )}

      {aiDemo ? (
        <DemoControls
          demo={aiDemo}
          modes={["", "limit", "busy", "disabled", "budget", "unavailable", "error", "bad_output"]}
          hint={<p className="text-ink-soft">Mock mode: this changes what “Summarise this employer” answers. It never changes an approval.</p>}
        />
      ) : null}
    </section>
  );
}
