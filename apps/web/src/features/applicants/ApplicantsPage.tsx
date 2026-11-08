"use client";

import Link from "next/link";
import { Button, buttonClass } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ApiError } from "@/lib/api";
import type { Applicant, ApplicationStatus } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { StatusBadge } from "@/features/jobs/StatusBadge";
import { useJob } from "@/features/jobs/useJobs";
import { yearsLabel } from "@/features/talent/labels";
import { describeApplicantsError } from "./messages";
import { useApplicants } from "./useApplicants";

/** The API says `submitted`, `reviewed`, `rejected`. The employer reads these. */
export const APPLICANT_STATUS_WORD: Record<ApplicationStatus, string> = { submitted: "New", reviewed: "Reviewed", rejected: "Not selected" };

const look: Record<ApplicationStatus, string> = {
  submitted: "bg-accent-tint text-accent-strong",
  reviewed: "bg-success-tint text-success",
  rejected: "bg-hairline text-ink",
};

/** The status as a word in a pill: never only a colour. */
export function ApplicantStatusPill({ status }: { status: ApplicationStatus }) {
  return <span className={`inline-flex shrink-0 items-center rounded-pill px-2.5 py-0.5 text-[0.8125rem] font-semibold ${look[status]}`}>{APPLICANT_STATUS_WORD[status]}</span>;
}

function ApplicantRow({ applicant, jobId }: { applicant: Applicant; jobId: string }) {
  const { candidate } = applicant;
  const titleId = `applicant-${applicant.id}`;
  // The candidate page keeps this job as its context, and Back returns here.
  const href = `/employer/talent/${encodeURIComponent(candidate.seeker_id)}?job=${encodeURIComponent(jobId)}&ctx=applicants`;
  const name = candidate.headline.trim() || "Applicant with no headline";
  return (
    <li>
      <article aria-labelledby={titleId} className="flex flex-col gap-3 rounded-card-lg border border-card-edge bg-card-warm p-5 shadow-card-soft">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 id={titleId} className="text-headline font-bold [overflow-wrap:anywhere]">
              <Link href={href} className="rounded-control hover:underline">
                {name}
              </Link>
            </h3>
            <p className="text-small text-ink-soft [overflow-wrap:anywhere]">
              {[candidate.location, yearsLabel(candidate.years_experience)].filter(Boolean).join(" · ")}
            </p>
          </div>
          <ApplicantStatusPill status={applicant.status} />
        </div>
        <p className="text-small text-ink-soft">Applied {formatDate(applicant.created_at)}</p>

        {candidate.skills.length > 0 ? (
          <ul aria-label="Skills" className="flex flex-wrap gap-2">
            {candidate.skills.slice(0, 6).map((skill) => (
              <li key={skill.name} className="rounded-pill bg-hairline px-3 py-1 text-small font-medium [overflow-wrap:anywhere]">
                {skill.name}
              </li>
            ))}
            {candidate.skills.length > 6 ? <li className="px-1 py-1 text-small text-ink-soft">+{candidate.skills.length - 6} more</li> : null}
          </ul>
        ) : null}

        <Link href={href} className="press inline-flex min-h-touch items-center self-start rounded-pill bg-accent-tint px-5 font-semibold text-accent-strong hover:bg-hairline">
          View profile
          <span className="sr-only">: {name}</span>
        </Link>
      </article>
    </li>
  );
}

function ListSkeleton() {
  return (
    <div role="status" aria-label="Loading the applicants" className="flex flex-col gap-4">
      <span className="sr-only">Loading the applicants…</span>
      {[0, 1, 2].map((n) => (
        <div key={n} aria-hidden="true" className="shell-skeleton h-44 rounded-card-lg bg-hairline" />
      ))}
    </div>
  );
}

const backLink = (
  <Link href="/employer/jobs" className="press -ml-3 inline-flex min-h-touch items-center self-start rounded-pill px-3 font-semibold text-accent hover:bg-accent-tint">
    ← Jobs
  </Link>
);

/** Who applied for one job, newest first. Read only: the API has no way for an employer to change an application. */
export function ApplicantsPage({ id }: { id: string }) {
  const job = useJob(id);
  const list = useApplicants(id);
  const applicants = list.data?.pages.flatMap((page) => page.items) ?? [];

  if (job.isError && job.error instanceof ApiError && job.error.status === 404) {
    return (
      <Card role="alert" className="flex max-w-narrow flex-col gap-4">
        <h1 className="text-headline font-semibold">We couldn’t find this job</h1>
        <p className="text-ink-soft">It may have been removed, or it may belong to a different account.</p>
        <Link href="/employer/jobs" className={buttonClass("secondary", "self-start")}>
          Back to your jobs
        </Link>
      </Card>
    );
  }

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        {backLink}
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-display font-semibold">Applicants</h1>
          {job.data ? <StatusBadge status={job.data.status} /> : null}
        </div>
        {job.data ? (
          <p className="text-ink-soft [overflow-wrap:anywhere]">
            For <Link href={`/employer/jobs/${encodeURIComponent(id)}`} className="font-semibold text-accent hover:underline">{job.data.title}</Link>. Newest first. You can read each profile and see why it fits; contact details stay locked until you unlock them.
          </p>
        ) : null}
      </div>

      <section aria-labelledby="applicants-title" className="flex flex-col gap-4">
        <h2 id="applicants-title" className="sr-only">
          People who applied
        </h2>
        {list.isPending ? (
          <ListSkeleton />
        ) : list.isError && !list.data ? (
          <Card role="alert" className="flex flex-col gap-4">
            <h3 className="text-headline font-semibold">We couldn’t load the applicants</h3>
            <p className="text-ink-soft">{describeApplicantsError(list.error)}</p>
            <Button className="self-start" onClick={() => void list.refetch()}>
              Try again
            </Button>
          </Card>
        ) : applicants.length === 0 ? (
          <Card role="status" className="flex flex-col gap-3">
            <h3 className="text-headline font-semibold">No one has applied yet</h3>
            <p className="text-ink-soft">
              {job.data?.status === "draft"
                ? "This job is a draft, so job seekers can’t see it. Publish it and applicants will show here."
                : "When a job seeker applies, they show here. You can also look for people yourself."}
            </p>
            <Link href={`/employer/talent${job.data?.status === "open" ? `?job=${encodeURIComponent(id)}` : ""}`} className={buttonClass("secondary", "min-h-touch self-start")}>
              Find talent
            </Link>
          </Card>
        ) : (
          <>
            <p role="status" className="text-small text-ink-soft">
              {applicants.length} {applicants.length === 1 ? "applicant" : "applicants"}
              {list.hasNextPage ? " so far" : ""}, newest first
            </p>
            <ul className="flex flex-col gap-4">
              {applicants.map((applicant) => (
                <ApplicantRow key={applicant.id} applicant={applicant} jobId={id} />
              ))}
            </ul>
            {list.hasNextPage ? (
              <Button variant="secondary" size="lg" className="self-center" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
                Show more
              </Button>
            ) : null}
            {list.isFetchNextPageError ? (
              <p role="alert" className="text-center text-danger">
                We couldn’t load more applicants. Check your connection, then try again.
              </p>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}

