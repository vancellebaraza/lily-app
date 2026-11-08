"use client";

import Link from "next/link";
import { Button, buttonClass } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ApiError } from "@/lib/api";
import { JobForm } from "./JobForm";
import { useJob } from "./useJobs";

function FormSkeleton() {
  return (
    <div role="status" aria-label="Loading the job" className="flex max-w-3xl flex-col gap-6">
      <span className="sr-only">Loading the job…</span>
      <div aria-hidden="true" className="shell-skeleton h-10 w-56 rounded-control bg-hairline" />
      <div aria-hidden="true" className="shell-skeleton h-72 rounded-card-lg bg-hairline" />
      <div aria-hidden="true" className="shell-skeleton h-48 rounded-card-lg bg-hairline" />
    </div>
  );
}

/** `/employer/jobs/new` has no id; `/employer/jobs/{id}` loads the job first. */
export function JobFormPage({ id }: { id: string | null }) {
  const job = useJob(id);
  if (id === null) return <JobForm job={null} />;
  if (job.isPending) return <FormSkeleton />;
  if (job.isError) {
    const missing = job.error instanceof ApiError && job.error.status === 404;
    return (
      <Card role="alert" className="flex max-w-narrow flex-col gap-4">
        <h1 className="text-headline font-semibold">{missing ? "We couldn’t find this job" : "We couldn’t load this job"}</h1>
        <p className="text-ink-soft">{missing ? "It may have been removed, or it may belong to a different account." : "Check your connection, then try again."}</p>
        {missing ? null : <Button onClick={() => void job.refetch()}>Try again</Button>}
        <Link href="/employer/jobs" className={buttonClass("secondary", "self-start")}>
          Back to your jobs
        </Link>
      </Card>
    );
  }
  return <JobForm key={job.data.id} job={job.data} />;
}
