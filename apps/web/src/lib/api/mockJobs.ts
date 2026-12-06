import { JOB_DRAFT_LIMITS, JOB_LIMITS } from "./types";
import type { Job, JobSkill } from "./types";

/** Checks for the pretend jobs routes. They follow the contract's table field by field. */

const tooLong = (max: number) => `Use ${max.toLocaleString("en-US")} characters or fewer.`;
const KEYS = ["title", "description", "location", "min_experience_years", "salary_max", "skills"];

const oneDecimal = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= JOB_LIMITS.years && Math.abs(value * 10 - Math.round(value * 10)) < 1e-9;

/** What is wrong with a create or replace body, by field. Empty when it is fine. */
export function checkJob(body: Record<string, unknown>): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const key of Object.keys(body)) if (!KEYS.includes(key)) fields[key] = "This field is not allowed.";
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (typeof body.title !== "string" || title.length < 1) fields.title = "Enter a job title.";
  else if (title.length > JOB_LIMITS.title) fields.title = tooLong(JOB_LIMITS.title);
  if (body.description !== undefined && (typeof body.description !== "string" || body.description.trim().length > JOB_LIMITS.description)) {
    fields.description = tooLong(JOB_LIMITS.description);
  }
  if (body.location !== undefined && (typeof body.location !== "string" || body.location.trim().length > JOB_LIMITS.location)) {
    fields.location = tooLong(JOB_LIMITS.location);
  }
  if (body.min_experience_years !== undefined && !oneDecimal(body.min_experience_years)) {
    fields.min_experience_years = `Enter a number from 0 to ${JOB_LIMITS.years}, with at most one decimal.`;
  }
  const salary = body.salary_max;
  if (salary !== undefined && salary !== null && (!Number.isInteger(salary) || (salary as number) < 0 || (salary as number) > JOB_LIMITS.salary)) {
    fields.salary_max = `Enter a whole amount in shillings from 0 to ${JOB_LIMITS.salary.toLocaleString("en-US")}.`;
  }
  if (body.skills !== undefined) {
    const skills = body.skills;
    if (!Array.isArray(skills) || skills.length > JOB_LIMITS.skills) fields.skills = `Add up to ${JOB_LIMITS.skills} skills.`;
    else {
      const seen = new Set<string>();
      for (const row of skills as Record<string, unknown>[]) {
        const name = typeof row?.name === "string" ? row.name.trim().toLowerCase() : "";
        if (!name || name.length > JOB_LIMITS.skillName) fields.skills = `Each skill needs a name of 1 to ${JOB_LIMITS.skillName} characters.`;
        else if (seen.has(name)) fields.skills = "Each skill can be listed only once.";
        else if (row.min_years !== undefined && !oneDecimal(row.min_years)) fields.skills = `Years for a skill must be from 0 to ${JOB_LIMITS.years}, with at most one decimal.`;
        seen.add(name);
      }
    }
  }
  return fields;
}

/** The body as the server keeps it: trimmed, skills lower-cased and sorted (most years first, then name). */
export function normaliseJob(body: Record<string, unknown>): Omit<Job, "id" | "status" | "applicant_count" | "created_at" | "updated_at"> {
  const skills: JobSkill[] = ((body.skills as Record<string, unknown>[] | undefined) ?? [])
    .map((row) => ({ name: String(row.name).trim().toLowerCase(), min_years: typeof row.min_years === "number" ? row.min_years : 0 }))
    .sort((a, b) => b.min_years - a.min_years || a.name.localeCompare(b.name));
  return {
    title: String(body.title).trim(),
    description: typeof body.description === "string" ? body.description.trim() : "",
    location: typeof body.location === "string" ? body.location.trim() : "",
    min_experience_years: typeof body.min_experience_years === "number" ? body.min_experience_years : 0,
    salary_max: typeof body.salary_max === "number" ? body.salary_max : null,
    skills,
  };
}

/** What is wrong with the notes sent to the AI job draft. */
export function checkDraftNotes(body: Record<string, unknown>): Record<string, string> {
  const fields: Record<string, string> = {};
  const L = JOB_DRAFT_LIMITS;
  for (const key of Object.keys(body)) if (!(key in L)) fields[key] = "This field is not allowed.";
  const text = (key: keyof typeof L) => (typeof body[key] === "string" ? (body[key] as string).trim() : "");
  if (text("role").length < 1 || text("role").length > L.role) fields.role = `Enter the role, 1 to ${L.role} characters.`;
  if (text("duties").length < 1 || text("duties").length > L.duties) fields.duties = `Enter the duties, 1 to ${L.duties.toLocaleString("en-US")} characters.`;
  for (const key of ["location", "must_haves", "pay"] as const) {
    if (body[key] !== undefined && (typeof body[key] !== "string" || text(key).length > L[key])) fields[key] = tooLong(L[key]);
  }
  return fields;
}
