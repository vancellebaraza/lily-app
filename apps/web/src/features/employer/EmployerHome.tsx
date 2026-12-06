"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CardTitle, homeCard, homePill, place, SoonCard, WelcomeCard } from "@/components/home/HomeParts";
import { firstNameOf } from "@/components/shell/initials";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { BriefcaseIcon, BuildingIcon, FlagIcon, SearchIcon, UnlockIcon } from "@/components/ui/icons";
import { useSession } from "@/features/auth/session";
import { useAllJobs } from "@/features/jobs/useJobs";
import { ProgressRing } from "@/features/seeker/ProgressRing";
import type { CompanyProfile } from "@/lib/api/types";
import { COMPANY_TOTAL, companyDoneCount, companyPercent, missingCompanyItems } from "./missing";
import { useCompany } from "./useCompany";

/** The cards rise once per page load, not every time someone comes back to Home. */
let introPlayed = false;

const icon = { width: 22, height: 22, strokeWidth: 2 } as const;

function CompanyCard({ company, animate }: { company: CompanyProfile; animate: boolean }) {
  const missing = missingCompanyItems(company);
  const complete = missing.length === 0;
  const shown = missing.slice(0, 3);
  const more = missing.length - shown.length;

  return (
    <section aria-labelledby="company-card-title" style={place(1)} className={`${homeCard} flex flex-col gap-4`}>
      <CardTitle id="company-card-title" tone="blue" icon={<BuildingIcon {...icon} />}>
        Your company
      </CardTitle>

      <div className="@container">
        <div className="flex flex-col items-center gap-4 @[17rem]:flex-row @[17rem]:gap-5">
          <ProgressRing
            percent={companyPercent(company)}
            done={companyDoneCount(company)}
            total={COMPANY_TOTAL}
            animate={animate}
            label="Company profile completeness"
          />
          {complete ? (
            <p className="font-bold">Everything is in place</p>
          ) : (
            <div className="flex min-w-0 flex-col gap-2 self-stretch @[17rem]:self-auto">
              <p className="text-small font-semibold">Still to add</p>
              <ul className="flex flex-col gap-1.5 text-ink-soft">
                {shown.map((item) => (
                  <li key={item.key} className="flex items-center gap-2">
                    <span aria-hidden="true" className="size-3.5 shrink-0 rounded-full border-2 border-line" />
                    <span className="truncate">{item.label}</span>
                  </li>
                ))}
              </ul>
              {more > 0 ? <p className="text-small text-ink-soft">and {more} more</p> : null}
            </div>
          )}
        </div>
      </div>

      {complete ? (
        <Link href="/employer/company" className="press inline-flex min-h-touch items-center self-start rounded-pill px-4 font-semibold text-accent hover:bg-accent-tint">
          Edit company profile
        </Link>
      ) : (
        <Link href="/employer/company" className={homePill}>
          Add details
        </Link>
      )}
    </section>
  );
}

function NextStepCard() {
  return (
    <section aria-labelledby="next-step-title" style={place(2)} className={`${homeCard} flex flex-col gap-3`}>
      <CardTitle id="next-step-title" tone="teal" icon={<FlagIcon {...icon} />}>
        Next step
      </CardTitle>
      <p className="text-ink-soft">Post a job, then search for candidates matched to it and unlock the ones you want to contact.</p>
    </section>
  );
}

/** "Your jobs": how many are published, in draft and closed, with a link to manage them. Loads and fails on its own. */
function JobsCard() {
  const jobs = useAllJobs();
  const rows = jobs.data?.items ?? [];
  const count = (status: string) => rows.filter((job) => job.status === status).length;
  const more = jobs.data?.capped ? "+" : "";
  return (
    <section aria-labelledby="your-jobs-title" style={place(3)} className={`${homeCard} flex flex-col gap-4 lg:col-span-4`}>
      <CardTitle id="your-jobs-title" tone="amber" icon={<BriefcaseIcon {...icon} />}>
        Your jobs
      </CardTitle>
      {jobs.isPending ? (
        <div role="status" aria-label="Loading your jobs" className="flex flex-col gap-2">
          <span className="sr-only">Loading your jobs…</span>
          <div aria-hidden="true" className="shell-skeleton h-5 w-40 rounded-control bg-hairline" />
          <div aria-hidden="true" className="shell-skeleton h-5 w-28 rounded-control bg-hairline" />
        </div>
      ) : jobs.isError ? (
        <>
          <p role="alert" className="text-ink-soft">
            We couldn’t load your jobs.
          </p>
          <button type="button" onClick={() => void jobs.refetch()} className="press inline-flex min-h-touch items-center self-start rounded-pill px-4 font-semibold text-accent hover:bg-accent-tint">
            Try again
          </button>
        </>
      ) : rows.length === 0 ? (
        <>
          <p className="text-ink-soft">You have not posted a job yet. Write one, or let the helper draft it from a few notes.</p>
          <Link href="/employer/jobs/new" className={homePill}>
            Post your first job
          </Link>
        </>
      ) : (
        <>
          <ul className="flex flex-col gap-1 text-ink-soft">
            <li>
              <strong className="text-ink">{count("open")}{more}</strong> published
            </li>
            <li>
              <strong className="text-ink">{count("draft")}{more}</strong> {count("draft") === 1 ? "draft" : "drafts"}
            </li>
            <li>
              <strong className="text-ink">{count("closed")}{more}</strong> closed
            </li>
          </ul>
          <Link href="/employer/jobs" className={homePill}>
            Manage jobs
          </Link>
        </>
      )}
    </section>
  );
}

function FindTalentCard() {
  return (
    <section aria-labelledby="find-talent-title" style={place(4)} className={`${homeCard} flex flex-col gap-4 lg:col-span-4`}>
      <CardTitle id="find-talent-title" tone="green" icon={<SearchIcon {...icon} />}>
        Find talent
      </CardTitle>
      <p className="text-ink-soft">Search job seekers by skill, place and experience, ranked by how well they fit.</p>
      <Link href="/employer/talent" className={homePill}>
        Search candidates
      </Link>
    </section>
  );
}

function HomeSkeleton() {
  const block = "shell-skeleton rounded-card-lg bg-hairline";
  return (
    <div role="status" aria-label="Loading your home" className="grid gap-6 lg:grid-cols-12">
      <span className="sr-only">Loading your home…</span>
      <div aria-hidden="true" className="shell-skeleton min-h-[44rem] rounded-welcome bg-hairline sm:min-h-[30rem] lg:col-span-8" />
      <div aria-hidden="true" className="flex flex-col gap-6 lg:col-span-4">
        <div className={`${block} h-72`} />
        <div className={`${block} h-32`} />
      </div>
      {[0, 1, 2].map((n) => (
        <div key={n} aria-hidden="true" className={`${block} h-40 lg:col-span-4`} />
      ))}
    </div>
  );
}

/** The approved employer's home: welcome card with three numbers, the company ring, a next step, a link to Find talent, and a Soon card. */
export function EmployerHome() {
  const { user } = useSession();
  const company = useCompany();
  // Decided once, when the cards first appear: later visits to Home do not replay the rise.
  const [intro] = useState(() => !introPlayed);
  const ready = Boolean(user) && company.isSuccess;
  useEffect(() => {
    if (ready) introPlayed = true;
  }, [ready]);

  if (!user) return null;
  if (company.isPending) return <HomeSkeleton />;
  if (company.isError) {
    return (
      <Card role="alert" className="flex max-w-narrow flex-col gap-4">
        <h1 className="text-headline font-semibold">We couldn’t load your home</h1>
        <p className="text-ink-soft">Check your connection, then try again.</p>
        <Button onClick={() => void company.refetch()}>Retry</Button>
      </Card>
    );
  }

  const data = company.data;
  const complete = missingCompanyItems(data).length === 0;
  return (
    <div className={`${intro ? "shell-intro " : ""}grid gap-6 lg:grid-cols-12`}>
      <WelcomeCard
        photo={{
          src: "/images/dashboard-banner.jpg",
          alt: "Three colleagues smiling at a table, one waving",
          narrowPosition: "object-[8%_30%]",
          widePosition: "@xl:object-[0%_35%]",
        }}
        greeting="Welcome,"
        name={firstNameOf(user.full_name)}
        line={complete ? "Your company profile is complete." : "Add your company details so candidates know who you are."}
        action={{ href: "/employer/company", label: complete ? "Edit company profile" : "Set up your company" }}
        stats={[
          { label: "Approval", value: "Approved" },
          { label: "Company profile", value: `${companyDoneCount(data)} of ${COMPANY_TOTAL}` },
          { label: "Email", value: user.email_verified ? "Verified" : "Not yet" },
        ]}
      />
      <div className="flex flex-col gap-6 lg:col-span-4">
        <CompanyCard company={data} animate={intro} />
        <NextStepCard />
      </div>
      <JobsCard />
      <FindTalentCard />
      <SoonCard i={5} tone="violet" icon={<UnlockIcon {...icon} />} title="Unlocked contacts" text="Candidates whose contact details you unlock will show here." />
    </div>
  );
}
