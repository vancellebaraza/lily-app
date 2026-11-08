import { z } from "zod";
import { AI_PLACEHOLDER, JOB_LIMITS } from "@/lib/api/types";
import type { AiJobDraft, Job, JobInput, JobStatus } from "@/lib/api/types";

/**
 * The job form keeps every field as text so a half-typed number is not lost. The limits are the
 * contract's, counted after trimming. `toInput` turns the text into the exact body the API takes.
 */

export type JobFormValues = {
  title: string;
  location: string;
  /** Years as typed: "" means 0. */
  years: string;
  /** Shillings as typed, commas allowed: "" means no ceiling. */
  salary: string;
  description: string;
  skills: { name: string; years: string }[];
};

export const EMPTY_JOB: JobFormValues = { title: "", location: "", years: "", salary: "", description: "", skills: [] };

const tooLong = (max: number) => `Use ${max.toLocaleString("en-US")} characters or fewer.`;
const YEARS_MESSAGE = `Enter a number from 0 to ${JOB_LIMITS.years}, with at most one decimal.`;
const SALARY_MESSAGE = `Enter a whole amount in shillings from 0 to ${JOB_LIMITS.salary.toLocaleString("en-US")}, like 60000.`;

/** A number from 0 to 60 with at most one decimal. Empty counts as fine (it means 0). */
export function validYears(text: string): boolean {
  const value = text.trim();
  if (value === "") return true;
  if (!/^\d+(\.\d)?$/.test(value)) return false;
  const number = Number(value);
  return number >= 0 && number <= JOB_LIMITS.years;
}

export function validSalary(text: string): boolean {
  const value = text.replace(/[,\s]/g, "");
  if (value === "") return true;
  if (!/^\d+$/.test(value)) return false;
  return Number(value) <= JOB_LIMITS.salary;
}

const skillKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

export const jobSchema = z
  .object({
    title: z.string().trim().min(1, "Enter a job title.").max(JOB_LIMITS.title, tooLong(JOB_LIMITS.title)),
    location: z.string().refine((v) => v.trim().length <= JOB_LIMITS.location, tooLong(JOB_LIMITS.location)),
    years: z.string().refine(validYears, YEARS_MESSAGE),
    salary: z.string().refine(validSalary, SALARY_MESSAGE),
    description: z.string().refine((v) => v.trim().length <= JOB_LIMITS.description, tooLong(JOB_LIMITS.description)),
    skills: z
      .array(
        z.object({
          name: z.string().refine((v) => v.trim().length > 0, "Name the skill, or remove this row.").refine((v) => v.trim().length <= JOB_LIMITS.skillName, tooLong(JOB_LIMITS.skillName)),
          years: z.string().refine(validYears, YEARS_MESSAGE),
        }),
      )
      .max(JOB_LIMITS.skills, `Add up to ${JOB_LIMITS.skills} skills.`),
  })
  .superRefine((values, ctx) => {
    const seen = new Set<string>();
    values.skills.forEach((row, index) => {
      const key = skillKey(row.name);
      if (!key) return;
      if (seen.has(key)) ctx.addIssue({ code: "custom", path: ["skills", index, "name"], message: "You already listed this skill." });
      seen.add(key);
    });
  });

export function toInput(values: JobFormValues): JobInput {
  return {
    title: values.title.trim(),
    description: values.description.trim(),
    location: values.location.trim(),
    min_experience_years: values.years.trim() === "" ? 0 : Number(values.years),
    salary_max: values.salary.replace(/[,\s]/g, "") === "" ? null : Number(values.salary.replace(/[,\s]/g, "")),
    skills: values.skills.map((row) => ({ name: skillKey(row.name), min_years: row.years.trim() === "" ? 0 : Number(row.years) })),
  };
}

export function fromJob(job: Job): JobFormValues {
  return {
    title: job.title,
    location: job.location,
    years: job.min_experience_years === 0 ? "" : String(job.min_experience_years),
    salary: job.salary_max === null ? "" : String(job.salary_max),
    description: job.description,
    skills: job.skills.map((skill) => ({ name: skill.name, years: skill.min_years === 0 ? "" : String(skill.min_years) })),
  };
}

/** The AI's draft as form text. Nothing is added: a missing detail stays "[add detail]". */
export function fromDraft(draft: AiJobDraft): JobFormValues {
  return {
    title: draft.title,
    location: draft.location,
    years: draft.min_experience_years === 0 ? "" : String(draft.min_experience_years),
    salary: draft.salary_max === null ? "" : String(draft.salary_max),
    description: draft.description,
    skills: draft.skills.map((skill) => ({ name: skill.name, years: skill.min_years === 0 ? "" : String(skill.min_years) })),
  };
}

/** Any "[add ...]" marker: the AI writes exactly "[add detail]", a nearby wording is still a gap. */
const MARKER = /\[add [^\]]*\]/i;
export const hasPlaceholder = (text: string | undefined | null) => Boolean(text && MARKER.test(text));
export { AI_PLACEHOLDER };

export type JobGap = { field: "title" | "location" | "description"; label: string };

/** Which fields still hold a placeholder. A job cannot be published (or saved while published) with one. */
export function gapsIn(values: Pick<JobFormValues, "title" | "location" | "description">): JobGap[] {
  const gaps: JobGap[] = [];
  if (hasPlaceholder(values.title)) gaps.push({ field: "title", label: "Job title" });
  if (hasPlaceholder(values.description)) gaps.push({ field: "description", label: "Description" });
  if (hasPlaceholder(values.location)) gaps.push({ field: "location", label: "Place" });
  return gaps;
}

export const STATUS_LABEL: Record<JobStatus, string> = { draft: "Draft", open: "Published", closed: "Closed" };
