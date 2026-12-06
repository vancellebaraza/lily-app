"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { SelectField } from "@/components/ui/SelectField";
import { TextField } from "@/components/ui/TextField";
import { ApiError, SEARCH_LIMITS } from "@/lib/api";
import type { JobSummary, SearchResult } from "@/lib/api";
import { useJob, usePublishedJobs } from "@/features/jobs/useJobs";
import { checkForm, cleanSkill, EMPTY_FORM, formFromQuery, hasFilters, paramsFromForm, queryFromForm } from "./filters";
import type { FilterForm } from "./filters";
import { availabilityLabel, salaryLabel, yearsLabel } from "./labels";
import { breakdownOf, fitWord, reasonsFor } from "./reasons";
import { readFailure, useCandidateSearch } from "./useTalent";

const AVAILABILITY_OPTIONS = [
  { value: "", label: "Any time" },
  { value: "now", label: "Available now" },
  { value: "1_month", label: "Within 1 month" },
  { value: "3_months", label: "Within 3 months" },
];

function SkillsInput({ skills, onChange }: { skills: string[]; onChange: (next: string[]) => void }) {
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState("");
  const input = useRef<HTMLInputElement>(null);

  function add() {
    const parts = draft.split(",").map(cleanSkill).filter(Boolean);
    if (parts.length === 0) return;
    const next = [...new Set([...skills, ...parts])];
    if (next.length > SEARCH_LIMITS.skills) {
      setNote(`You can ask for up to ${SEARCH_LIMITS.skills} skills.`);
      return;
    }
    setNote("");
    onChange(next);
    setDraft("");
    input.current?.focus();
  }

  return (
    <div className="flex flex-col gap-2">
      <TextField
        ref={input}
        label="Skills"
        hint="Type a skill and press Add. A candidate needs at least one of them."
        error={note || undefined}
        value={draft}
        placeholder="For example: excel"
        autoComplete="off"
        enterKeyHint="done"
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            add();
          }
        }}
        trailing={
          <button type="button" onClick={add} className="press min-h-touch rounded-pill px-4 font-semibold text-accent hover:bg-accent-tint">
            Add
          </button>
        }
      />
      {skills.length > 0 ? (
        <ul aria-label="Skills you are looking for" className="flex flex-wrap gap-2">
          {skills.map((skill) => (
            <li key={skill}>
              <button
                type="button"
                onClick={() => onChange(skills.filter((s) => s !== skill))}
                aria-label={`Remove ${skill}`}
                className="press inline-flex min-h-touch max-w-full items-center gap-2 rounded-pill bg-accent-tint px-4 text-small font-semibold text-accent-strong"
              >
                <span className="truncate [overflow-wrap:anywhere]">{skill}</span>
                <span aria-hidden="true">×</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * "Match to one of your jobs". Only published jobs are listed. With none chosen the search works as it
 * always did. A job's own skills, years, place and pay fill in for anything left empty below.
 */
function JobPicker({ jobs, value, onChange }: { jobs: UseQueryResult<JobSummary[]>; value: string; onChange: (id: string) => void }) {
  const listed = jobs.data ?? [];
  // Plain text, not alerts: the search results keep the page's only alert for themselves.
  if (jobs.isError) {
    return (
      <div className="flex flex-col gap-2 rounded-control border border-card-edge bg-card-warm p-4 text-small">
        <p className="font-semibold">Matching to a job isn’t available right now</p>
        <p className="text-ink-soft">We couldn’t load your jobs. You can still search with the filters below.</p>
        <Button variant="quiet" className="self-start" onClick={() => void jobs.refetch()}>
          Reload my jobs
        </Button>
      </div>
    );
  }
  if (jobs.isSuccess && listed.length === 0) {
    return (
      <div className="flex flex-col gap-1 rounded-control border border-card-edge bg-card-warm p-4 text-small">
        <p className="font-semibold">Match candidates to a job</p>
        <p className="text-ink-soft">
          You have no published jobs yet. <Link href="/employer/jobs" className="font-semibold text-accent underline">Publish a job</Link> and pick it here to rank candidates against it.
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      <SelectField
        label="Match to one of your jobs"
        value={jobs.isPending ? "" : value}
        disabled={jobs.isPending}
        onChange={(event) => onChange(event.target.value)}
        options={[
          { value: "", label: jobs.isPending ? "Loading your jobs…" : "No job: use the filters below" },
          ...listed.map((job) => ({ value: job.id, label: job.location ? `${job.title} (${job.location})` : job.title })),
        ]}
      />
      <p className="text-small text-ink-soft">
        {value ? "Candidates are ranked against this job’s skills, experience, place and pay. Anything you fill in below replaces that part." : "Optional. Pick a published job to rank candidates against it."}
      </p>
    </div>
  );
}

function SearchForm({ initial, onSearch, jobs }: { initial: FilterForm; onSearch: (form: FilterForm) => void; jobs: UseQueryResult<JobSummary[]> }) {
  const [form, setForm] = useState(initial);
  const [shown, setShown] = useState(false);
  const errors = shown ? checkForm(form) : {};
  const set = <K extends keyof FilterForm>(key: K, value: FilterForm[K]) => setForm((current) => ({ ...current, [key]: value }));

  return (
    <form
      aria-label="Search filters"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setShown(true);
        if (Object.keys(checkForm(form)).length === 0) onSearch(form);
      }}
      className="flex flex-col gap-4"
    >
      <JobPicker jobs={jobs} value={form.job} onChange={(id) => set("job", id)} />
      <SkillsInput skills={form.skills} onChange={(skills) => set("skills", skills)} />
      <TextField
        label="Place"
        value={form.location}
        error={errors.location}
        placeholder="For example: Nairobi"
        autoComplete="off"
        onChange={(event) => set("location", event.target.value)}
      />
      <SelectField
        label="When can they start?"
        value={form.availability}
        options={AVAILABILITY_OPTIONS}
        onChange={(event) => set("availability", event.target.value as FilterForm["availability"])}
      />
      <TextField
        label="Years of experience, at least"
        inputMode="decimal"
        value={form.years}
        error={errors.years}
        placeholder="For example: 3"
        onChange={(event) => set("years", event.target.value)}
      />
      <TextField
        label="Most you can pay a month (KES)"
        inputMode="numeric"
        value={form.salary}
        error={errors.salary}
        placeholder="For example: 60000"
        onChange={(event) => set("salary", event.target.value)}
      />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" size="lg">
          Search
        </Button>
        {hasFilters(form) ? (
          <Button
            variant="quiet"
            onClick={() => {
              setForm(EMPTY_FORM);
              setShown(false);
              onSearch(EMPTY_FORM);
            }}
          >
            Clear filters
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function ResultCard({ result, filters, from }: { result: SearchResult; filters: FilterForm; from: string }) {
  const reasons = reasonsFor(result, filters);
  const matched = new Set(result.match.matched_skills);
  const href = `/employer/talent/${encodeURIComponent(result.candidate_id)}${from ? `?from=${encodeURIComponent(from)}` : ""}`;
  const titleId = `candidate-${result.candidate_id}`;
  return (
    <li>
      <article aria-labelledby={titleId} className="flex flex-col gap-3 rounded-card-lg border border-card-edge bg-card-warm p-5 shadow-card-soft">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-headline font-bold [overflow-wrap:anywhere]">
              <Link href={href} className="rounded-control hover:underline">
                {result.headline}
              </Link>
            </h2>
            <p className="text-small text-ink-soft">
              {result.location} · {yearsLabel(result.years_experience)} · {availabilityLabel(result.availability)}
            </p>
            <p className="text-small text-ink-soft">{salaryLabel(result.expected_salary)}</p>
          </div>
          <div className="shrink-0 text-right">
            <p className="sr-only">
              Match score {result.match.score} out of 100. {fitWord(result.match.score)}.
            </p>
            <p aria-hidden="true" className="text-display font-semibold leading-none tabular-nums">
              {result.match.score}
            </p>
            <p aria-hidden="true" className="text-small font-semibold text-accent-strong">
              {fitWord(result.match.score)}
            </p>
          </div>
        </div>

        {result.skills.length > 0 ? (
          <ul aria-label="Skills" className="flex flex-wrap gap-2">
            {result.skills.slice(0, 8).map((skill) => (
              <li
                key={skill.name}
                className={`rounded-pill px-3 py-1 text-small font-medium [overflow-wrap:anywhere] ${
                  matched.has(skill.name) ? "bg-accent text-on-accent" : "bg-hairline text-ink"
                }`}
              >
                {skill.name}
                {matched.has(skill.name) ? <span className="sr-only"> (matches your search)</span> : null}
              </li>
            ))}
            {result.skills.length > 8 ? <li className="px-1 py-1 text-small text-ink-soft">+{result.skills.length - 8} more</li> : null}
          </ul>
        ) : null}

        <ul className="flex list-disc flex-col gap-1 pl-5 text-small text-ink-soft marker:text-ink-soft/60">
          {reasons.slice(0, 4).map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>

        <details className="text-small">
          <summary className="min-h-touch cursor-pointer py-2 font-semibold text-accent">How this score adds up</summary>
          <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 pb-1">
            {breakdownOf(result).map((row) => (
              <div key={row.label} className="contents">
                <dt className="text-ink-soft">{row.label}</dt>
                <dd className="text-right font-semibold tabular-nums">{row.points}</dd>
              </div>
            ))}
            <dt className="border-t border-line pt-1 font-semibold">Total</dt>
            <dd className="border-t border-line pt-1 text-right font-semibold tabular-nums">{result.match.score}</dd>
          </dl>
        </details>

        <Link href={href} className="press inline-flex min-h-touch items-center self-start rounded-pill bg-accent-tint px-5 font-semibold text-accent-strong hover:bg-hairline">
          View profile
          <span className="sr-only">: {result.headline}</span>
        </Link>
      </article>
    </li>
  );
}

function ResultsSkeleton() {
  return (
    <div role="status" aria-label="Searching" className="flex flex-col gap-4">
      <span className="sr-only">Searching…</span>
      {[0, 1, 2].map((n) => (
        <div key={n} aria-hidden="true" className="shell-skeleton h-52 rounded-card-lg bg-hairline" />
      ))}
    </div>
  );
}

export function TalentSearchPage() {
  const router = useRouter();
  const pathname = usePathname();
  const queryString = useSearchParams().toString();
  const asked = useMemo(() => formFromQuery(new URLSearchParams(queryString)), [queryString]);
  const jobs = usePublishedJobs();
  // A job in the address that is not (or no longer) published is left out, and the page says so.
  const jobGone = Boolean(asked.job) && jobs.isSuccess && !jobs.data.some((job) => job.id === asked.job);
  const filters = useMemo(() => (jobGone ? { ...asked, job: "" } : asked), [asked, jobGone]);
  const params = useMemo(() => (Object.keys(checkForm(filters)).length === 0 ? paramsFromForm(filters) : {}), [filters]);
  // With a job in the address, wait to learn whether it is still published before searching.
  const search = useCandidateSearch(params, !asked.job || !jobs.isPending);
  const chosen = useJob(filters.job || null);
  const chosenJob = chosen.data;
  // For the plain-word reasons: what the search used, the job's own values filling what was left empty.
  const effective = useMemo<FilterForm>(
    () =>
      chosenJob
        ? {
            ...filters,
            skills: filters.skills.length > 0 ? filters.skills : chosenJob.skills.map((skill) => skill.name),
            location: filters.location || chosenJob.location,
            years: filters.years || (chosenJob.min_experience_years > 0 ? String(chosenJob.min_experience_years) : ""),
            salary: filters.salary || (chosenJob.salary_max !== null ? String(chosenJob.salary_max) : ""),
          }
        : filters,
    [filters, chosenJob],
  );
  const results = search.data?.pages.flatMap((page) => page.items) ?? [];
  const searched = hasFilters(filters);
  const from = queryFromForm(filters);

  // Changing the filters remounts the form, so it starts from what the address says (Back works too).
  const formKey = from;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display font-semibold">Find talent</h1>
        <p className="max-w-prose text-ink-soft">
          Search job seekers by skill, place and experience. Names and contact details stay hidden until you unlock a candidate.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[22rem_1fr] lg:items-start">
        <Card className="lg:sticky lg:top-6">
          <SearchForm
            key={formKey}
            initial={filters}
            jobs={jobs}
            onSearch={(form) => {
              const next = queryFromForm(form);
              router.push(next ? `${pathname}?${next}` : pathname, { scroll: false });
            }}
          />
        </Card>

        <section aria-labelledby="results-title" className="flex min-w-0 flex-col gap-4">
          <h2 id="results-title" className="sr-only">
            Results
          </h2>
          {jobGone ? (
            <p className="rounded-control bg-attention-tint p-4 text-small text-attention">
              The job in this link is not published any more, so the search is not matched to it. Pick another job, or search with filters.
            </p>
          ) : null}
          {chosenJob && !jobGone ? (
            <p className="text-small text-ink-soft">
              Matched to <strong className="text-ink [overflow-wrap:anywhere]">{chosenJob.title}</strong>.
            </p>
          ) : null}
          {search.isPending ? (
            <ResultsSkeleton />
          ) : search.isError && !search.data ? (
            <Card role="alert" className="flex flex-col gap-4">
              <h3 className="text-headline font-semibold">The search didn’t work</h3>
              <p className="text-ink-soft">
                {search.error instanceof ApiError && search.error.status === 404 && filters.job
                  ? "We couldn’t find that job. Pick another one, or search without a job."
                  : readFailure(search.error, "the results")}
              </p>
              <Button className="self-start" onClick={() => void search.refetch()}>
                Try again
              </Button>
            </Card>
          ) : results.length === 0 ? (
            <Card role="status" className="flex flex-col gap-2">
              <h3 className="text-headline font-semibold">{searched ? "No candidates match" : "No candidates yet"}</h3>
              <p className="text-ink-soft">
                {searched
                  ? "Try fewer skills, a wider place, or a higher pay limit. Candidates must have a mostly complete profile to appear."
                  : "Job seekers show up here once they have filled in most of their profile."}
              </p>
            </Card>
          ) : (
            <>
              <p role="status" className="text-small text-ink-soft">
                {results.length} {results.length === 1 ? "candidate" : "candidates"} shown, best match first
                {search.hasNextPage ? "" : "."}
              </p>
              <ul className="flex flex-col gap-4">
                {results.map((result) => (
                  <ResultCard key={result.candidate_id} result={result} filters={effective} from={from} />
                ))}
              </ul>
              {search.hasNextPage ? (
                <Button
                  variant="secondary"
                  size="lg"
                  className="self-center"
                  loading={search.isFetchingNextPage}
                  onClick={() => void search.fetchNextPage()}
                >
                  Show more
                </Button>
              ) : null}
              {search.isFetchNextPageError ? (
                <p role="alert" className="text-center text-danger">
                  {readFailure(search.error, "more results")}
                </p>
              ) : null}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
