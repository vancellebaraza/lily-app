import type { AiMatchSummary, Availability, Job } from "./types";

/**
 * Pieces of the pretend "Explain this match": the rule-based reasons, a believable AI summary, and the
 * fingerprint the pretend cache uses. The route itself is in mock.ts.
 */

/** The part of a candidate these builders read. The contact details are not here, so they cannot leak. */
export type Profiled = {
  headline: string;
  location: string;
  expected_salary: number | null;
  availability: Availability;
  years_experience: number;
  skills: { name: string; years: number }[];
};

/** Seeded candidates who have agreed to AI summaries. The first demo job seeker did not, so that case shows. */
export const SEED_NOT_AGREED = new Set(["00000000-0000-4000-8000-000000000102"]);

const lower = (text: string) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
const yrs = (n: number) => `${n} ${n === 1 ? "year" : "years"}`;
const kes = (n: number) => `KES ${n.toLocaleString("en-US")}`;
const AVAILABLE: Record<Availability, string> = { now: "now", "1_month": "in 1 month", "3_months": "in 3 months" };

/** The rule-based reasons: plain sentences from the profile and the job, built without AI. */
export function buildWhy(candidate: Profiled, job: Job): { strengths: string[]; gaps: string[] } {
  const strengths: string[] = [];
  const gaps: string[] = [];

  for (const wanted of job.skills) {
    const has = candidate.skills.find((skill) => skill.name.toLowerCase() === wanted.name.toLowerCase());
    if (!has) gaps.push(`No ${wanted.name} on the profile.`);
    else if (wanted.min_years > 0 && has.years < wanted.min_years) gaps.push(`Has ${wanted.name} (${yrs(has.years)}); the job asks for ${yrs(wanted.min_years)}.`);
    else strengths.push(`Has ${wanted.name} (${yrs(has.years)}).`);
  }

  if (job.min_experience_years > 0) {
    const line = `${yrs(candidate.years_experience)} of experience; the job asks for ${yrs(job.min_experience_years)}.`;
    (candidate.years_experience >= job.min_experience_years ? strengths : gaps).push(line);
  }

  if (job.location.trim()) {
    if (candidate.location.trim().toLowerCase() === job.location.trim().toLowerCase()) strengths.push(`Based in ${candidate.location}, where the job is.`);
    else gaps.push(`Based in ${candidate.location || "an unstated place"}; the job is in ${job.location}.`);
  }

  if (job.salary_max !== null && candidate.expected_salary !== null) {
    const line = `Expects ${kes(candidate.expected_salary)} a month; the job pays up to ${kes(job.salary_max)}.`;
    (candidate.expected_salary <= job.salary_max ? strengths : gaps).push(line);
  }

  if (candidate.availability === "now") strengths.push("Available now.");
  else gaps.push(`Available ${AVAILABLE[candidate.availability]}, not now.`);

  return { strengths, gaps };
}

/** A short paragraph and up to five points each way. Built only from what the profile and the job say. */
export function buildAiSummary(candidate: Profiled, job: Job, why: { strengths: string[]; gaps: string[] }): AiMatchSummary {
  const where = candidate.location ? ` based in ${candidate.location}` : "";
  const opening = `${candidate.headline || "This candidate"}${where}, with ${yrs(candidate.years_experience)} of experience.`;
  const best = why.strengths[0] ? ` On the points the job lists, ${why.strengths[0].charAt(0).toLowerCase()}${why.strengths[0].slice(1)}` : "";
  const open = why.gaps[0] ? ` The main open question: ${why.gaps[0].charAt(0).toLowerCase()}${why.gaps[0].slice(1)}` : " Nothing on the profile stands out as missing for this job.";
  return {
    text: `${opening}${best}${open} This reads the profile against “${job.title}” and is a starting point for your own review.`.slice(0, 800),
    // Worded differently from the rule-based lines, as a real summary would be.
    strongest_points: why.strengths.slice(0, 5).map((line) => `Worth noting: ${lower(line.replace(/.$/, ""))}`),
    gaps: why.gaps.slice(0, 5).map((line) => `Ask about: ${lower(line.replace(/.$/, ""))}`),
  };
}

/** The text the pretend AI would be sent. When it changes, the cached summary is built again. */
export function fingerprint(candidate: Profiled, job: Job): string {
  return JSON.stringify([
    candidate.headline,
    candidate.location,
    candidate.expected_salary,
    candidate.availability,
    candidate.years_experience,
    candidate.skills,
    job.title,
    job.description,
    job.location,
    job.min_experience_years,
    job.salary_max,
    job.skills,
  ]);
}
