import type { ApplicationStatus, JobStatus, PublicJob } from "@/lib/api";
import { formatDate, formatKes } from "@/lib/format";

/** The company, or a plain line when the employer has not named it. */
export const companyOf = (name: string) => name.trim() || "Company name not given";

export const placeOf = (location: string) => location.trim() || "Place not given";

export const payOf = (salary: number | null) => (salary === null ? "Pay not stated" : `Up to ${formatKes(salary)} a month`);

export function experienceOf(years: number): string {
  if (years <= 0) return "No experience needed";
  return `${years} ${years === 1 ? "year" : "years"} experience or more`;
}

export const skillYears = (years: number) => (years > 0 ? `${years}+ ${years === 1 ? "year" : "years"}` : "any experience");

/** One line under a job's title: place, pay and when it was posted. */
export const summaryOf = (job: Pick<PublicJob, "location" | "salary_max" | "created_at">) =>
  [placeOf(job.location), payOf(job.salary_max), `Posted ${formatDate(job.created_at)}`].join(" · ");

/** The API says `submitted`, `reviewed`, `rejected`. People read these. */
export const STATUS_WORD: Record<ApplicationStatus, string> = { submitted: "Sent", reviewed: "Reviewed", rejected: "Not selected" };
export const STATUS_SENTENCE: Record<ApplicationStatus, string> = {
  submitted: "Sent. The employer has not looked at it yet.",
  reviewed: "The employer has looked at your application.",
  rejected: "The employer chose someone else for this job.",
};

export const JOB_STATE_NOTE: Partial<Record<JobStatus, string>> = {
  closed: "This job is closed. It is no longer taking applications.",
  draft: "This job is not open.",
};
