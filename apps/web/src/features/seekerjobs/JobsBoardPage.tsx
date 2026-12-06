"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { CheckIcon } from "@/components/ui/icons";
import { TextField } from "@/components/ui/TextField";
import type { PublicJob } from "@/lib/api";
import { checkForm, EMPTY_BROWSE, formFromQuery, hasFilters, paramsFromForm, queryFromForm } from "./filters";
import type { BrowseForm } from "./filters";
import { companyOf, summaryOf } from "./labels";
import { describeLoadError, loadHint } from "./messages";
import { useAllApplications, useJobBrowse } from "./useSeekerJobs";

const MAX_SKILLS_SHOWN = 6;

function BrowseFilters({ initial, onSearch }: { initial: BrowseForm; onSearch: (form: BrowseForm) => void }) {
  const [form, setForm] = useState(initial);
  const [shown, setShown] = useState(false);
  const errors = shown ? checkForm(form) : {};
  const set = (key: keyof BrowseForm, value: string) => setForm((current) => ({ ...current, [key]: value }));

  return (
    <form
      aria-label="Search jobs"
      role="search"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setShown(true);
        if (Object.keys(checkForm(form)).length === 0) onSearch(form);
      }}
      className="flex flex-col gap-4"
    >
      <TextField
        label="Job title"
        value={form.q}
        error={errors.q}
        placeholder="For example: accountant"
        autoComplete="off"
        enterKeyHint="search"
        onChange={(event) => set("q", event.target.value)}
      />
      <TextField
        label="Place"
        value={form.location}
        error={errors.location}
        placeholder="For example: Nairobi"
        autoComplete="off"
        enterKeyHint="search"
        onChange={(event) => set("location", event.target.value)}
      />
      <TextField
        label="Skill"
        hint="One skill, spelled in full."
        value={form.skill}
        error={errors.skill}
        placeholder="For example: excel"
        autoComplete="off"
        enterKeyHint="search"
        onChange={(event) => set("skill", event.target.value)}
      />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" size="lg">
          Search jobs
        </Button>
        {hasFilters(form) ? (
          <Button
            variant="quiet"
            onClick={() => {
              setForm(EMPTY_BROWSE);
              setShown(false);
              onSearch(EMPTY_BROWSE);
            }}
          >
            Clear filters
          </Button>
        ) : null}
      </div>
    </form>
  );
}

/** The word "Applied", with a tick, so it never depends on colour. */
export function AppliedTag() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-pill bg-success-tint px-2.5 py-0.5 text-[0.8125rem] font-semibold text-success">
      <CheckIcon width={14} height={14} strokeWidth={2.5} aria-hidden="true" />
      Applied
    </span>
  );
}

function JobCard({ job, applied, from }: { job: PublicJob; applied: boolean; from: string }) {
  const href = `/seeker/jobs/${encodeURIComponent(job.id)}${from ? `?from=${encodeURIComponent(from)}` : ""}`;
  const titleId = `job-${job.id}`;
  const skills = job.skills.slice(0, MAX_SKILLS_SHOWN);
  return (
    <li>
      <article aria-labelledby={titleId} className="flex flex-col gap-3 rounded-card-lg border border-card-edge bg-card-warm p-5 shadow-card-soft">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id={titleId} className="text-headline font-bold [overflow-wrap:anywhere]">
              <Link href={href} className="rounded-control hover:underline">
                {job.title}
              </Link>
            </h2>
            <p className="font-medium text-ink-soft [overflow-wrap:anywhere]">{companyOf(job.company_name)}</p>
          </div>
          {applied ? <AppliedTag /> : null}
        </div>
        <p className="text-small text-ink-soft">{summaryOf(job)}</p>
        {skills.length > 0 ? (
          <ul aria-label="Skills" className="flex flex-wrap gap-2">
            {skills.map((skill) => (
              <li key={skill.name} className="rounded-pill bg-hairline px-3 py-1 text-small font-medium text-ink [overflow-wrap:anywhere]">
                {skill.name}
              </li>
            ))}
            {job.skills.length > skills.length ? <li className="px-1 py-1 text-small text-ink-soft">+{job.skills.length - skills.length} more</li> : null}
          </ul>
        ) : null}
        <Link href={href} className="press inline-flex min-h-touch items-center self-start rounded-pill bg-accent-tint px-5 font-semibold text-accent-strong hover:bg-hairline">
          {applied ? "View application" : "View job"}
          <span className="sr-only">: {job.title}</span>
        </Link>
      </article>
    </li>
  );
}

function ListSkeleton() {
  return (
    <div role="status" aria-label="Loading jobs" className="flex flex-col gap-4">
      <span className="sr-only">Loading jobs…</span>
      {[0, 1, 2].map((n) => (
        <div key={n} aria-hidden="true" className="shell-skeleton h-44 rounded-card-lg bg-hairline" />
      ))}
    </div>
  );
}

/** `/seeker/jobs`: every open job, newest first, with the three filters the API allows. */
export function JobsBoardPage() {
  const router = useRouter();
  const pathname = usePathname();
  const queryString = useSearchParams().toString();
  const filters = useMemo(() => formFromQuery(new URLSearchParams(queryString)), [queryString]);
  const invalid = Object.keys(checkForm(filters)).length > 0;
  const params = useMemo(() => (invalid ? {} : paramsFromForm(filters)), [filters, invalid]);
  const board = useJobBrowse(params);
  // Which of these the seeker already applied for. If it cannot be read, the tags are simply left off.
  const applications = useAllApplications();
  const appliedIds = useMemo(() => new Set((applications.data?.items ?? []).map((row) => row.job_id)), [applications.data]);
  const jobs = board.data?.pages.flatMap((page) => page.items) ?? [];
  const searched = hasFilters(filters);
  const from = queryFromForm(filters);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display font-semibold">Jobs</h1>
        <p className="max-w-prose text-ink-soft">Open jobs from employers on Apptitude, newest first. Pick one to read it and apply.</p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[20rem_1fr] lg:items-start">
        <Card className="lg:sticky lg:top-6">
          {/* Changing the filters remounts the form, so it starts from what the address says (Back works too). */}
          <BrowseFilters
            key={from}
            initial={filters}
            onSearch={(form) => {
              const next = queryFromForm(form);
              router.push(next ? `${pathname}?${next}` : pathname, { scroll: false });
            }}
          />
        </Card>

        <section aria-labelledby="jobs-results-title" className="flex min-w-0 flex-col gap-4">
          <h2 id="jobs-results-title" className="sr-only">
            Results
          </h2>
          {board.isPending ? (
            <ListSkeleton />
          ) : board.isError && !board.data ? (
            <Card role="alert" className="flex flex-col gap-4">
              <h3 className="text-headline font-semibold">We couldn’t load the jobs</h3>
              <p className="text-ink-soft">{loadHint(board.error)}</p>
              <Button className="self-start" onClick={() => void board.refetch()}>
                Try again
              </Button>
            </Card>
          ) : jobs.length === 0 ? (
            <Card role="status" className="flex flex-col gap-3">
              <h3 className="text-headline font-semibold">{searched ? "No jobs match" : "No jobs are open right now"}</h3>
              <p className="text-ink-soft">
                {searched
                  ? "Try fewer words, a wider place, or a different skill. A skill has to match one on the job exactly, so try its plain name."
                  : "New jobs appear here as soon as employers publish them. Check back soon. A complete profile helps employers find you in the meantime."}
              </p>
              {searched ? (
                <Button
                  variant="secondary"
                  className="self-start"
                  onClick={() => router.push(pathname, { scroll: false })}
                >
                  Clear filters
                </Button>
              ) : (
                <Link href="/seeker/profile" className="press inline-flex min-h-touch items-center self-start rounded-pill bg-accent-tint px-5 font-semibold text-accent-strong hover:bg-hairline">
                  Go to my profile
                </Link>
              )}
            </Card>
          ) : (
            <>
              <p role="status" className="text-small text-ink-soft">
                {jobs.length} {jobs.length === 1 ? "job" : "jobs"} shown, newest first
                {board.hasNextPage ? "" : "."}
              </p>
              <ul className="flex flex-col gap-4">
                {jobs.map((job) => (
                  <JobCard key={job.id} job={job} applied={appliedIds.has(job.id)} from={from} />
                ))}
              </ul>
              {board.hasNextPage ? (
                <Button variant="secondary" size="lg" className="self-center" loading={board.isFetchingNextPage} onClick={() => void board.fetchNextPage()}>
                  Show more
                </Button>
              ) : null}
              {board.isFetchNextPageError ? (
                <p role="alert" className="text-center text-danger">
                  {describeLoadError(board.error, "more jobs")}
                </p>
              ) : null}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
