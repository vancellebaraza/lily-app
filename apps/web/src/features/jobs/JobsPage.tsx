"use client";

import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Button, buttonClass } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import { api } from "@/lib/api";
import type { JobSummary } from "@/lib/api";
import { formatDate, formatKes } from "@/lib/format";
import { describeActionError } from "./messages";
import { gapsIn, hasPlaceholder } from "./schema";
import { StatusBadge } from "./StatusBadge";
import { jobKey, useJobActions, useJobList } from "./useJobs";

type Asking = { id: string; action: "publish" | "close" } | null;

const dangerButton =
  "press inline-flex min-h-touch items-center justify-center rounded-pill border-2 border-danger px-5 font-medium text-danger transition-colors duration-(--motion-duration) ease-press hover:bg-danger-tint disabled:cursor-not-allowed disabled:opacity-60";

function JobsSkeleton() {
  return (
    <div role="status" aria-label="Loading your jobs" className="flex max-w-3xl flex-col gap-4">
      <span className="sr-only">Loading your jobs…</span>
      {[0, 1, 2].map((n) => (
        <div key={n} aria-hidden="true" className="shell-skeleton h-36 rounded-card-lg bg-hairline" />
      ))}
    </div>
  );
}

/**
 * One job: its title, status, place, dates and the one or two things you can do. Publish and Close ask
 * first, in the card. Publish first reads the whole job: if it is missing a description or still says
 * "[add detail]" it is not published, and the card says where to fix it.
 */
function JobRow({ job, asking, onAsk, note, onNote }: { job: JobSummary; asking: Asking; onAsk: (next: Asking) => void; note: string | undefined; onNote: (text: string | undefined) => void }) {
  const actions = useJobActions();
  const client = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const mine = asking?.id === job.id ? asking.action : null;
  const titleId = `job-${job.id}`;

  useEffect(() => {
    if (mine) confirmButton.current?.focus();
  }, [mine]);

  function cancel() {
    onAsk(null);
    requestAnimationFrame(() => opener.current?.focus());
  }

  async function run() {
    if (!mine) return;
    setBusy(true);
    onNote(undefined);
    try {
      if (mine === "publish") {
        const full = await client.fetchQuery({ queryKey: jobKey(job.id), queryFn: () => api.getJob(job.id), staleTime: 0 });
        const gaps = gapsIn(full);
        if (gaps.length > 0 || !full.description.trim()) {
          onAsk(null);
          onNote(
            !full.description.trim()
              ? "This job has no description yet, so it can’t be published. Open it and add one."
              : `This job still says “[add detail]” in ${gaps.map((g) => g.label.toLowerCase()).join(" and ")}. Open it and fill that in before publishing.`,
          );
          return;
        }
        await actions.publish.mutateAsync(job.id);
        toast.show("Job published. Job seekers can see it now.", "success");
      } else {
        await actions.close.mutateAsync(job.id);
        toast.show("Job closed.", "success");
      }
      onAsk(null);
    } catch (error) {
      onAsk(null);
      onNote(describeActionError(error, mine).text);
      // A 409 means the list is out of date: read it again.
      void actions.refresh(job.id);
      void client.invalidateQueries({ queryKey: ["employer", "jobs"] });
    } finally {
      setBusy(false);
    }
  }

  return (
    <li>
      <article aria-labelledby={titleId} className="flex flex-col gap-3 rounded-card-lg border border-card-edge bg-card-warm p-5 shadow-card-soft">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 id={titleId} className="min-w-0 text-headline font-bold [overflow-wrap:anywhere]">
            <Link href={`/employer/jobs/${encodeURIComponent(job.id)}`} className="rounded-control hover:underline">
              {job.title}
            </Link>
          </h2>
          <StatusBadge status={job.status} />
        </div>
        <p className="text-small text-ink-soft">
          {job.location ? (
            <span className={hasPlaceholder(job.location) ? "font-semibold text-attention" : ""}>{job.location} · </span>
          ) : null}
          Created {formatDate(job.created_at)}
          {job.salary_max !== null ? ` · Up to ${formatKes(job.salary_max)} a month` : ""}
          {job.status !== "draft" ? ` · ${job.applicant_count} ${job.applicant_count === 1 ? "applicant" : "applicants"}` : ""}
        </p>

        {note ? (
          <p role="alert" className="rounded-control border-2 border-attention bg-attention-tint p-3 text-small [overflow-wrap:anywhere]">
            {note}
          </p>
        ) : null}

        {mine ? (
          <div
            role="group"
            aria-label={mine === "publish" ? `Publish ${job.title}?` : `Close ${job.title}?`}
            onKeyDown={(event) => {
              if (event.key === "Escape") cancel();
            }}
            className="rise-in flex flex-col gap-3 rounded-control border-2 border-accent p-4"
          >
            <p className="font-semibold">
              {mine === "publish" ? "Publish this job? Job seekers will be able to see it and apply." : "Close this job? Job seekers will no longer see it, and it can’t be opened again."}
            </p>
            <div className="flex flex-wrap gap-3">
              <Button ref={confirmButton} loading={busy} onClick={() => void run()} className={mine === "close" ? "bg-danger text-on-accent hover:bg-danger" : ""}>
                {mine === "publish" ? "Yes, publish" : "Yes, close it"}
              </Button>
              <Button variant="quiet" onClick={cancel}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-3">
            {job.status !== "closed" ? (
              <Link href={`/employer/jobs/${encodeURIComponent(job.id)}`} className={buttonClass("secondary", "min-h-touch")}>
                Edit<span className="sr-only">: {job.title}</span>
              </Link>
            ) : (
              <Link href={`/employer/jobs/${encodeURIComponent(job.id)}`} className={buttonClass("secondary", "min-h-touch")}>
                View<span className="sr-only">: {job.title}</span>
              </Link>
            )}
            {job.status !== "draft" ? (
              <Link href={`/employer/jobs/${encodeURIComponent(job.id)}/applicants`} className={buttonClass("secondary", "min-h-touch")}>
                Applicants ({job.applicant_count})<span className="sr-only">: {job.title}</span>
              </Link>
            ) : null}
            {job.status === "draft" ? (
              <Button
                ref={opener}
                className="min-h-touch"
                onClick={() => {
                  onNote(undefined);
                  onAsk({ id: job.id, action: "publish" });
                }}
                aria-label={`Publish ${job.title}`}
              >
                Publish
              </Button>
            ) : null}
            {job.status === "open" ? (
              <button
                ref={opener}
                type="button"
                className={dangerButton}
                aria-label={`Close ${job.title}`}
                onClick={() => {
                  onNote(undefined);
                  onAsk({ id: job.id, action: "close" });
                }}
              >
                Close
              </button>
            ) : null}
          </div>
        )}
      </article>
    </li>
  );
}

export function JobsPage() {
  const list = useJobList();
  const [asking, setAsking] = useState<Asking>(null);
  const [notes, setNotes] = useState<Record<string, string | undefined>>({});
  const jobs = list.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-display font-semibold">Your jobs</h1>
          <p className="max-w-prose text-ink-soft">Write a job, publish it, and close it when you have found someone. Only published jobs are matched to candidates.</p>
        </div>
        {jobs.length > 0 ? (
          <Link href="/employer/jobs/new" className={buttonClass("primary", "min-h-touch")}>
            New job
          </Link>
        ) : null}
      </header>

      <section aria-labelledby="jobs-list-title" className="flex max-w-3xl flex-col gap-4">
        <h2 id="jobs-list-title" className="sr-only">
          Jobs
        </h2>
        {list.isPending ? (
          <JobsSkeleton />
        ) : list.isError && !list.data ? (
          <Card role="alert" className="flex flex-col gap-4">
            <h3 className="text-headline font-semibold">We couldn’t load your jobs</h3>
            <p className="text-ink-soft">Check your connection, then try again.</p>
            <Button className="self-start" onClick={() => void list.refetch()}>
              Try again
            </Button>
          </Card>
        ) : jobs.length === 0 ? (
          <Card role="status" className="flex flex-col gap-3">
            <h3 className="text-headline font-semibold">Post your first job</h3>
            <p className="text-ink-soft">
              A job tells candidates what you need. Write it yourself or type a few notes and let the helper draft it. You can save it as a draft and publish when you are ready.
            </p>
            <Link href="/employer/jobs/new" className={buttonClass("primary", "min-h-touch self-start")}>
              Write your first job
            </Link>
          </Card>
        ) : (
          <>
            <p role="status" className="text-small text-ink-soft">
              {jobs.length} {jobs.length === 1 ? "job" : "jobs"}, newest first
            </p>
            <ul className="flex flex-col gap-4">
              {jobs.map((job) => (
                <JobRow key={job.id} job={job} asking={asking} onAsk={setAsking} note={notes[job.id]} onNote={(text) => setNotes((n) => ({ ...n, [job.id]: text }))} />
              ))}
            </ul>
            {list.hasNextPage ? (
              <Button variant="secondary" size="lg" className="self-center" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
                Show more
              </Button>
            ) : null}
            {list.isFetchNextPageError ? (
              <p role="alert" className="text-center text-danger">
                We couldn’t load more jobs. Check your connection, then try again.
              </p>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}
