"use client";

import Link from "next/link";
import { Button, buttonClass } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import type { ApplicationStatus, MyApplication } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { companyOf, JOB_STATE_NOTE, STATUS_SENTENCE, STATUS_WORD } from "./labels";
import { describeLoadError, loadHint } from "./messages";
import { useMyApplications } from "./useSeekerJobs";

const look: Record<ApplicationStatus, string> = {
  submitted: "bg-accent-tint text-accent-strong",
  reviewed: "bg-success-tint text-success",
  rejected: "bg-hairline text-ink",
};

/** The status as a word in a pill: never only a colour. */
export function ApplicationStatusPill({ status }: { status: ApplicationStatus }) {
  return <span className={`inline-flex shrink-0 items-center rounded-pill px-2.5 py-0.5 text-[0.8125rem] font-semibold ${look[status]}`}>{STATUS_WORD[status]}</span>;
}

function ApplicationRow({ application }: { application: MyApplication }) {
  const titleId = `application-${application.id}`;
  const open = application.job_status === "open";
  const note = JOB_STATE_NOTE[application.job_status];
  return (
    <li>
      <article aria-labelledby={titleId} className="flex flex-col gap-3 rounded-card-lg border border-card-edge bg-card-warm p-5 shadow-card-soft">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id={titleId} className="text-headline font-bold [overflow-wrap:anywhere]">
              {/* A closed job has no page any more (the API answers 404), so only an open one is a link. */}
              {open ? (
                <Link href={`/seeker/jobs/${encodeURIComponent(application.job_id)}`} className="rounded-control hover:underline">
                  {application.job_title}
                </Link>
              ) : (
                application.job_title
              )}
            </h2>
            <p className="font-medium text-ink-soft [overflow-wrap:anywhere]">{companyOf(application.company_name)}</p>
          </div>
          <ApplicationStatusPill status={application.status} />
        </div>
        <p className="text-small text-ink-soft">Applied {formatDate(application.created_at)}</p>
        <p>{STATUS_SENTENCE[application.status]}</p>
        {note ? <p className="rounded-control bg-hairline p-3 text-small font-medium">{note}</p> : null}
      </article>
    </li>
  );
}

function ListSkeleton() {
  return (
    <div role="status" aria-label="Loading your applications" className="flex max-w-3xl flex-col gap-4">
      <span className="sr-only">Loading your applications…</span>
      {[0, 1, 2].map((n) => (
        <div key={n} aria-hidden="true" className="shell-skeleton h-36 rounded-card-lg bg-hairline" />
      ))}
    </div>
  );
}

/** `/seeker/applications`: the seeker's own applications, newest first. */
export function ApplicationsPage() {
  const list = useMyApplications();
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display font-semibold">Applications</h1>
        <p className="max-w-prose text-ink-soft">The jobs you have applied for, newest first, and what has happened to each.</p>
      </header>

      <section aria-labelledby="applications-title" className="flex max-w-3xl flex-col gap-4">
        <h2 id="applications-title" className="sr-only">
          Your applications
        </h2>
        {list.isPending ? (
          <ListSkeleton />
        ) : list.isError && !list.data ? (
          <Card role="alert" className="flex flex-col gap-4">
            <h3 className="text-headline font-semibold">We couldn’t load your applications</h3>
            <p className="text-ink-soft">{loadHint(list.error)}</p>
            <Button className="self-start" onClick={() => void list.refetch()}>
              Try again
            </Button>
          </Card>
        ) : rows.length === 0 ? (
          <Card role="status" className="flex flex-col gap-3">
            <h3 className="text-headline font-semibold">You haven’t applied for any jobs yet</h3>
            <p className="text-ink-soft">When you apply for a job it shows here, with what the employer did with it.</p>
            <Link href="/seeker/jobs" className={buttonClass("primary", "min-h-touch self-start")}>
              Find a job
            </Link>
          </Card>
        ) : (
          <>
            <p role="status" className="text-small text-ink-soft">
              {rows.length} {rows.length === 1 ? "application" : "applications"} shown, newest first
              {list.hasNextPage ? "" : "."}
            </p>
            <ul className="flex flex-col gap-4">
              {rows.map((row) => (
                <ApplicationRow key={row.id} application={row} />
              ))}
            </ul>
            {list.hasNextPage ? (
              <Button variant="secondary" size="lg" className="self-center" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
                Show more
              </Button>
            ) : null}
            {list.isFetchNextPageError ? (
              <p role="alert" className="text-center text-danger">
                {describeLoadError(list.error, "more applications")}
              </p>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}
