"use client";

import Link from "next/link";
import { CardTitle, homeCard, homePill, place } from "@/components/home/HomeParts";
import { BriefcaseIcon, ClipboardIcon } from "@/components/ui/icons";
import { formatCount } from "@/lib/format";
import { useAllApplications, useOpenJobCount } from "./useSeekerJobs";

const icon = { width: 22, height: 22, strokeWidth: 2 } as const;
const retry = "press inline-flex min-h-touch items-center self-start rounded-pill px-4 font-semibold text-accent hover:bg-accent-tint";

function CardSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-2">
      <span className="sr-only">{label}…</span>
      <div aria-hidden="true" className="shell-skeleton h-9 w-24 rounded-control bg-hairline" />
      <div aria-hidden="true" className="shell-skeleton h-5 w-40 rounded-control bg-hairline" />
    </div>
  );
}

function Failed({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <div className="flex flex-col gap-2">
      <p role="alert" className="text-ink-soft">
        We couldn’t load {what}.
      </p>
      <button type="button" onClick={onRetry} className={retry}>
        Try again
      </button>
    </div>
  );
}

const number = "font-editorial text-[2.5rem] leading-none tabular-nums";

/** "Jobs for you": how many jobs are open now, and a link to browse them. Loads and fails on its own. */
export function JobsForYouCard() {
  const count = useOpenJobCount();
  return (
    <section aria-labelledby="jobs-for-you-title" style={place(3)} className={`${homeCard} flex flex-col gap-4 lg:col-span-4`}>
      <CardTitle id="jobs-for-you-title" tone="amber" icon={<BriefcaseIcon {...icon} />}>
        Jobs for you
      </CardTitle>
      {count.isPending ? (
        <CardSkeleton label="Loading open jobs" />
      ) : count.isError ? (
        <Failed what="the jobs" onRetry={() => void count.refetch()} />
      ) : (
        <div className="flex flex-col gap-1">
          <p className={number}>{formatCount(count.data.count, count.data.capped)}</p>
          <p className="text-ink-soft">
            {count.data.count === 0 ? "No jobs are open right now. New ones show here as employers publish them." : `open ${count.data.count === 1 && !count.data.capped ? "job" : "jobs"} you can apply for`}
          </p>
        </div>
      )}
      <Link href="/seeker/jobs" className={homePill}>
        Browse jobs
      </Link>
    </section>
  );
}

/** "Applications": how many the seeker sent and how many are still waiting for the employer. */
export function ApplicationsCard() {
  const all = useAllApplications();
  const rows = all.data?.items ?? [];
  const waiting = rows.filter((row) => row.status === "submitted").length;
  return (
    <section aria-labelledby="applications-card-title" style={place(4)} className={`${homeCard} flex flex-col gap-4 lg:col-span-4`}>
      <CardTitle id="applications-card-title" tone="green" icon={<ClipboardIcon {...icon} />}>
        Applications
      </CardTitle>
      {all.isPending ? (
        <CardSkeleton label="Loading your applications" />
      ) : all.isError ? (
        <Failed what="your applications" onRetry={() => void all.refetch()} />
      ) : rows.length === 0 ? (
        <div className="flex flex-col gap-1">
          <p className={number}>0</p>
          <p className="text-ink-soft">You haven’t applied for a job yet. The ones you apply for show here.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <p className={number}>{formatCount(rows.length, all.data?.capped)}</p>
          <p className="text-ink-soft">
            {rows.length === 1 && !all.data?.capped ? "application sent" : "applications sent"}
            {waiting > 0 ? `, ${formatCount(waiting, all.data?.capped)} waiting for a reply` : ""}
          </p>
        </div>
      )}
      <Link href={rows.length === 0 && all.isSuccess ? "/seeker/jobs" : "/seeker/applications"} className={homePill}>
        {rows.length === 0 && all.isSuccess ? "Find a job" : "See applications"}
      </Link>
    </section>
  );
}
