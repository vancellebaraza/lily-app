"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Button, buttonClass } from "@/components/ui/Button";
import { CheckIcon } from "@/components/ui/icons";
import { useToast } from "@/components/ui/Toast";
import type { PublicJobDetail } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { companyOf } from "./labels";
import { describeApplyError } from "./messages";
import type { ApplyProblem } from "./messages";
import { useApply } from "./useSeekerJobs";

type Props = {
  job: PublicJobDetail;
  /** False until the list of the seeker's applications has loaded, so we do not offer Apply too early. */
  known: boolean;
  /** When the seeker applied, or null. A date of "" means they did, but we do not have the date. */
  appliedAt: string | null;
  /** The job turned out to be closed while the page was open. */
  onClosed: () => void;
};

/**
 * The one place a seeker applies. Apply asks first, in place (no dialog, so nothing traps focus): it says
 * what the employer will see, then "Yes, apply" sends it. The moment the server says 201 the button is
 * replaced by "Applied" and the date. Every other answer is said in plain words under the button.
 */
export function ApplyPanel({ job, known, appliedAt, onClosed }: Props) {
  const apply = useApply(job);
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<ApplyProblem | null>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (asking) confirmButton.current?.focus();
  }, [asking]);

  function cancel() {
    setAsking(false);
    requestAnimationFrame(() => opener.current?.focus());
  }

  async function send() {
    setProblem(null);
    try {
      await apply.mutateAsync();
      setAsking(false);
      toast.show("Application sent.", "success");
    } catch (error) {
      setAsking(false);
      const next = describeApplyError(error);
      if (next.kind === "closed") onClosed();
      // "Already applied" is not a failure: the page switches to the applied state below.
      setProblem(next.kind === "applied" ? null : next);
    }
  }

  if (appliedAt !== null) {
    return (
      <section aria-labelledby="applied-title" className="flex flex-col gap-3 rounded-card-lg border-2 border-success bg-success-tint p-5">
        <div role="status" className="flex flex-col gap-1">
          <h2 id="applied-title" className="flex items-center gap-2 text-headline font-bold text-success">
            <CheckIcon width={22} height={22} strokeWidth={2.5} aria-hidden="true" />
            Applied
          </h2>
          <p className="text-ink">
            {appliedAt ? `You applied on ${formatDate(appliedAt)}. ` : "You have applied for this job. "}
            {companyOf(job.company_name)} has your application.
          </p>
        </div>
        <Link href="/seeker/applications" className={buttonClass("secondary", "min-h-touch self-start")}>
          See my applications
        </Link>
      </section>
    );
  }

  return (
    <section aria-labelledby="apply-title" className="flex flex-col gap-3 rounded-card-lg border border-card-edge bg-card-warm p-5 shadow-card-soft">
      <h2 id="apply-title" className="text-headline font-bold">
        Apply for this job
      </h2>

      {problem ? (
        <div role="alert" className="flex flex-col gap-1 rounded-control border-2 border-danger bg-danger-tint p-3 text-small">
          <p className="font-semibold text-danger">{problem.title}</p>
          <p className="[overflow-wrap:anywhere]">{problem.text}</p>
        </div>
      ) : null}

      {asking ? (
        <div
          role="group"
          aria-label={`Apply for ${job.title}?`}
          onKeyDown={(event) => {
            if (event.key === "Escape") cancel();
          }}
          className="rise-in flex flex-col gap-3 rounded-control border-2 border-accent p-4"
        >
          <p className="font-semibold [overflow-wrap:anywhere]">
            Send your application for {job.title} at {companyOf(job.company_name)}?
          </p>
          <p className="text-small text-ink-soft">
            The employer will see your headline, place, skills and years of experience. Your name, email and phone stay hidden until they unlock your contact details. You can’t take an application back.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button ref={confirmButton} loading={apply.isPending} onClick={() => void send()}>
              Yes, apply
            </Button>
            <Button variant="quiet" onClick={cancel} disabled={apply.isPending}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <>
          <p className="text-ink-soft">One tap sends your profile to the employer. We ask you to confirm first.</p>
          <Button
            ref={opener}
            size="lg"
            className="self-start"
            disabled={!known}
            aria-busy={!known || undefined}
            onClick={() => {
              setProblem(null);
              setAsking(true);
            }}
          >
            Apply for this job
          </Button>
        </>
      )}
    </section>
  );
}
