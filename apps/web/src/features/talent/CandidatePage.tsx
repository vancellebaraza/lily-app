"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ApiError } from "@/lib/api";
import type { Candidate } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { ContactCard } from "./ContactCard";
import { MatchExplain } from "./MatchExplain";
import { availabilityLabel, salaryLabel, yearsLabel } from "./labels";
import { UnlockFlow } from "./UnlockFlow";
import { readFailure, useCandidate, useContact } from "./useTalent";

const section = "flex flex-col gap-3 rounded-card-lg border border-card-edge bg-card-warm p-6 shadow-card-soft";

function monthYear(iso: string | null) {
  return iso ? formatDate(iso).replace(/^\d+ /, "") : "";
}

function Profile({ candidate }: { candidate: Candidate }) {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <section aria-labelledby="about-title" className={section}>
        <h2 id="about-title" className="text-headline font-bold">
          About
        </h2>
        <p className="whitespace-pre-line text-ink [overflow-wrap:anywhere]">{candidate.summary || "No summary written."}</p>
      </section>

      <section aria-labelledby="skills-title" className={section}>
        <h2 id="skills-title" className="text-headline font-bold">
          Skills
        </h2>
        {candidate.skills.length === 0 ? (
          <p className="text-ink-soft">No skills listed.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {candidate.skills.map((skill) => (
              <li key={skill.name} className="rounded-pill bg-hairline px-3 py-1 text-small font-medium [overflow-wrap:anywhere]">
                {skill.name}
                <span className="text-ink-soft"> · {skill.years} {skill.years === 1 ? "yr" : "yrs"}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="work-title" className={section}>
        <h2 id="work-title" className="text-headline font-bold">
          Work experience
        </h2>
        {candidate.experience.length === 0 ? (
          <p className="text-ink-soft">No work experience listed.</p>
        ) : (
          <ol className="flex flex-col gap-4">
            {candidate.experience.map((job) => (
              <li key={`${job.company}-${job.start}`} className="flex flex-col gap-0.5">
                <p className="font-semibold [overflow-wrap:anywhere]">{job.title}</p>
                <p className="text-small text-ink-soft [overflow-wrap:anywhere]">
                  {job.company} · {monthYear(job.start)} to {job.end ? monthYear(job.end) : "now"}
                </p>
                {job.description ? <p className="mt-1 text-small [overflow-wrap:anywhere]">{job.description}</p> : null}
              </li>
            ))}
          </ol>
        )}
      </section>

      <section aria-labelledby="edu-title" className={section}>
        <h2 id="edu-title" className="text-headline font-bold">
          Education
        </h2>
        {candidate.education.length === 0 ? (
          <p className="text-ink-soft">No education listed.</p>
        ) : (
          <ol className="flex flex-col gap-4">
            {candidate.education.map((row) => (
              <li key={`${row.school}-${row.qualification}`} className="flex flex-col gap-0.5">
                <p className="font-semibold [overflow-wrap:anywhere]">{row.qualification}</p>
                <p className="text-small text-ink-soft [overflow-wrap:anywhere]">
                  {row.school}
                  {row.start || row.end ? ` · ${monthYear(row.start)}${row.start && row.end ? " to " : ""}${monthYear(row.end)}` : ""}
                </p>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

function PageSkeleton() {
  return (
    <div role="status" aria-label="Loading the candidate" className="flex flex-col gap-6">
      <span className="sr-only">Loading the candidate…</span>
      <div aria-hidden="true" className="shell-skeleton h-24 rounded-card-lg bg-hairline" />
      <div aria-hidden="true" className="shell-skeleton h-56 rounded-card-lg bg-hairline" />
      <div aria-hidden="true" className="shell-skeleton h-40 rounded-card-lg bg-hairline" />
    </div>
  );
}

export function CandidatePage({ id }: { id: string }) {
  const params = useSearchParams();
  const from = params.get("from") ?? "";
  // The job this person is seen for: chosen on Find talent (it is inside `from`), or the job they applied to.
  const jobId = (params.get("job") ?? new URLSearchParams(from).get("job") ?? "").trim().slice(0, 64);
  const fromApplicants = params.get("ctx") === "applicants" && jobId !== "";
  const back = fromApplicants ? `/employer/jobs/${encodeURIComponent(jobId)}/applicants` : `/employer/talent${from ? `?${from}` : ""}`;
  const candidate = useCandidate(id);
  const unlocked = candidate.data?.unlocked === true;
  const contact = useContact(id, unlocked);
  const [justUnlocked, setJustUnlocked] = useState(false);

  const backLink = (
    <Link href={back} className="press -ml-3 inline-flex min-h-touch items-center self-start rounded-pill px-3 font-semibold text-accent hover:bg-accent-tint">
      {fromApplicants ? "← Back to applicants" : "← Back to results"}
    </Link>
  );

  if (candidate.isPending) {
    return (
      <div className="flex max-w-3xl flex-col gap-4">
        {backLink}
        <PageSkeleton />
      </div>
    );
  }

  if (candidate.isError && !candidate.data) {
    const missing = candidate.error instanceof ApiError && candidate.error.status === 404;
    return (
      <div className="flex max-w-3xl flex-col gap-4">
        {backLink}
        <Card role="alert" className="flex flex-col gap-4">
          <h1 className="text-headline font-semibold">{missing ? "This candidate isn’t available" : "We couldn’t load this candidate"}</h1>
          <p className="text-ink-soft">{missing ? "They may have taken their profile down. Go back to the results to pick someone else." : readFailure(candidate.error, "this candidate")}</p>
          {missing ? null : (
            <Button className="self-start" onClick={() => void candidate.refetch()}>
              Try again
            </Button>
          )}
        </Card>
      </div>
    );
  }

  const data = candidate.data as Candidate;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      {backLink}
      <header className="flex flex-col gap-2">
        <h1 className="text-display font-semibold [overflow-wrap:anywhere]">{data.headline}</h1>
        <p className="text-ink-soft">
          {data.location} · {yearsLabel(data.years_experience)} · {availabilityLabel(data.availability)}
        </p>
        <p className="text-ink-soft">{salaryLabel(data.expected_salary)}</p>
      </header>

      {unlocked ? (
        <ContactCard
          contact={contact.data}
          loading={contact.isPending}
          error={contact.isError ? contact.error : null}
          onRetry={() => void contact.refetch()}
          focusOnShow={justUnlocked}
        />
      ) : (
        <UnlockFlow candidate={data} onUnlocked={() => setJustUnlocked(true)} />
      )}

      {jobId ? <MatchExplain candidateId={data.candidate_id} jobId={jobId} /> : null}

      <Profile candidate={data} />
    </div>
  );
}
