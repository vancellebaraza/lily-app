"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button, buttonClass } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ApiError } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { ApplyPanel } from "./ApplyPanel";
import { companyOf, experienceOf, payOf, placeOf, skillYears } from "./labels";
import { loadHint } from "./messages";
import { useAppliedTo, usePublicJob } from "./useSeekerJobs";

function DetailSkeleton() {
  return (
    <div role="status" aria-label="Loading the job" className="flex max-w-3xl flex-col gap-6">
      <span className="sr-only">Loading the job…</span>
      <div aria-hidden="true" className="shell-skeleton h-24 rounded-card-lg bg-hairline" />
      <div aria-hidden="true" className="shell-skeleton h-36 rounded-card-lg bg-hairline" />
      <div aria-hidden="true" className="shell-skeleton h-64 rounded-card-lg bg-hairline" />
    </div>
  );
}

const quietLink = "press -ml-3 inline-flex min-h-touch items-center self-start rounded-pill px-3 font-semibold text-accent hover:bg-accent-tint";

/** The seeker opened a job that is closed, taken down, or never existed (the API answers all three with 404). */
function NotOpen({ back }: { back: string }) {
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <Link href={back} className={quietLink}>
        ← All jobs
      </Link>
      <Card role="status" className="flex flex-col gap-3">
        <h1 className="text-headline font-semibold">This job isn’t open any more</h1>
        <p className="text-ink-soft">The employer may have closed it, or taken it down. If you applied for it, you can still see your application in your list.</p>
        <div className="flex flex-wrap gap-3">
          <Link href="/seeker/jobs" className={buttonClass("primary", "min-h-touch")}>
            Browse other jobs
          </Link>
          <Link href="/seeker/applications" className={buttonClass("secondary", "min-h-touch")}>
            My applications
          </Link>
        </div>
      </Card>
    </div>
  );
}

/** `/seeker/jobs/{id}`: everything the API gives about one job, and the Apply panel. */
export function JobDetailPage({ id }: { id: string }) {
  const from = useSearchParams().get("from") ?? "";
  const back = `/seeker/jobs${from ? `?${from}` : ""}`;
  const job = usePublicJob(id);
  const { known, application } = useAppliedTo(id);
  const [closed, setClosed] = useState(false);

  if (job.isPending) return <DetailSkeleton />;
  if (job.isError && job.error instanceof ApiError && job.error.status === 404) return <NotOpen back={back} />;
  if (job.isError) {
    return (
      <div className="flex max-w-3xl flex-col gap-4">
        <Link href={back} className={quietLink}>
          ← All jobs
        </Link>
        <Card role="alert" className="flex flex-col gap-4">
          <h1 className="text-headline font-semibold">We couldn’t load this job</h1>
          <p className="text-ink-soft">{loadHint(job.error)}</p>
          <Button className="self-start" onClick={() => void job.refetch()}>
            Try again
          </Button>
        </Card>
      </div>
    );
  }

  const data = job.data;
  const facts = [
    { label: "Place", value: placeOf(data.location) },
    { label: "Pay", value: payOf(data.salary_max) },
    { label: "Experience", value: experienceOf(data.min_experience_years) },
    { label: "Posted", value: formatDate(data.created_at) },
  ];
  const appliedAt = application ? application.created_at : null;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link href={back} className={quietLink}>
        ← All jobs
      </Link>

      <header className="flex flex-col gap-1">
        <h1 className="text-display font-semibold [overflow-wrap:anywhere]">{data.title}</h1>
        <p className="text-lead font-medium text-ink-soft [overflow-wrap:anywhere]">{companyOf(data.company_name)}</p>
      </header>

      {closed ? (
        <Card role="status" className="flex flex-col gap-3">
          <h2 className="text-headline font-semibold">This job has just closed</h2>
          <p className="text-ink-soft">It is not taking applications any more. Nothing was sent.</p>
          <Link href="/seeker/jobs" className={buttonClass("primary", "min-h-touch self-start")}>
            Browse other jobs
          </Link>
        </Card>
      ) : (
        <ApplyPanel job={data} known={known} appliedAt={appliedAt} onClosed={() => setClosed(true)} />
      )}

      <section aria-labelledby="facts-title" className="rounded-card-lg border border-card-edge bg-card-warm p-5 shadow-card-soft">
        <h2 id="facts-title" className="sr-only">
          About the job
        </h2>
        <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
          {facts.map((fact) => (
            <div key={fact.label} className="min-w-0">
              <dt className="text-small font-semibold text-ink-soft">{fact.label}</dt>
              <dd className="font-medium [overflow-wrap:anywhere]">{fact.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="description-title" className="flex flex-col gap-3 rounded-card-lg border border-card-edge bg-card-warm p-5 shadow-card-soft">
        <h2 id="description-title" className="text-headline font-bold">
          What the job involves
        </h2>
        {data.description.trim() ? (
          <p className="whitespace-pre-line [overflow-wrap:anywhere]">{data.description}</p>
        ) : (
          <p className="text-ink-soft">The employer has not added a description.</p>
        )}
      </section>

      <section aria-labelledby="skills-title" className="flex flex-col gap-3 rounded-card-lg border border-card-edge bg-card-warm p-5 shadow-card-soft">
        <h2 id="skills-title" className="text-headline font-bold">
          Skills they ask for
        </h2>
        {data.skills.length === 0 ? (
          <p className="text-ink-soft">No particular skills are listed.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {data.skills.map((skill) => (
              <li key={skill.name} className="rounded-pill bg-hairline px-3 py-1 text-small font-medium [overflow-wrap:anywhere]">
                {skill.name}
                <span className="text-ink-soft"> · {skillYears(skill.min_years)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
