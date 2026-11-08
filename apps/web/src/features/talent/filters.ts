import type { Availability, SearchParams } from "@/lib/api";
import { SEARCH_LIMITS } from "@/lib/api";

/** What the search form holds: plain strings, so a half-typed number is not lost. */
export type FilterForm = {
  /** One of the employer's published jobs, or "". The search then matches against it. */
  job: string;
  skills: string[];
  location: string;
  availability: "" | Availability;
  years: string;
  salary: string;
};

export const EMPTY_FORM: FilterForm = { job: "", skills: [], location: "", availability: "", years: "", salary: "" };

const AVAILABLE: readonly string[] = ["now", "1_month", "3_months"];

/** A skill as the search wants it: trimmed, lower case, one space between words. */
export const cleanSkill = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();

/** Reads the address bar. Anything that does not make sense is dropped, not sent to the API. */
export function formFromQuery(query: URLSearchParams): FilterForm {
  const skills = [...new Set((query.get("skills") ?? "").split(",").map(cleanSkill).filter(Boolean))].slice(0, SEARCH_LIMITS.skills);
  const availability = query.get("availability") ?? "";
  return {
    job: (query.get("job") ?? "").trim().slice(0, 64),
    skills,
    location: (query.get("location") ?? "").trim().slice(0, SEARCH_LIMITS.location),
    availability: AVAILABLE.includes(availability) ? (availability as Availability) : "",
    years: query.get("years") ?? "",
    salary: query.get("salary") ?? "",
  };
}

/** Writes the address bar, leaving out what is empty so the link stays short. */
export function queryFromForm(form: FilterForm): string {
  const query = new URLSearchParams();
  if (form.job) query.set("job", form.job);
  if (form.skills.length > 0) query.set("skills", form.skills.join(","));
  if (form.location.trim()) query.set("location", form.location.trim());
  if (form.availability) query.set("availability", form.availability);
  if (form.years.trim()) query.set("years", form.years.trim());
  if (form.salary.trim()) query.set("salary", form.salary.trim().replace(/[,\s]/g, ""));
  return query.toString();
}

export type FilterErrors = Partial<Record<"years" | "salary" | "location", string>>;

/** Checks the numbers the way the API will, so the message comes before the request does. */
export function checkForm(form: FilterForm): FilterErrors {
  const errors: FilterErrors = {};
  if (form.years.trim()) {
    const years = Number(form.years);
    if (!Number.isFinite(years) || years < 0 || years > SEARCH_LIMITS.years) {
      errors.years = `Enter a number from 0 to ${SEARCH_LIMITS.years}.`;
    }
  }
  if (form.salary.trim()) {
    const salary = Number(form.salary.replace(/[,\s]/g, ""));
    if (!Number.isInteger(salary) || salary < 0) errors.salary = "Enter a whole amount in shillings, like 60000.";
  }
  if (form.location.trim().length > SEARCH_LIMITS.location) errors.location = `Use ${SEARCH_LIMITS.location} characters or fewer.`;
  return errors;
}

/** The API's parameters for a form that passed `checkForm`. */
export function paramsFromForm(form: FilterForm): SearchParams {
  const params: SearchParams = {};
  if (form.job) params.job_id = form.job;
  if (form.skills.length > 0) params.skills = form.skills;
  if (form.location.trim()) params.location = form.location.trim();
  if (form.availability) params.availability = form.availability;
  if (form.years.trim()) params.min_experience_years = Number(form.years);
  if (form.salary.trim()) params.max_salary = Number(form.salary.replace(/[,\s]/g, ""));
  return params;
}

export const hasFilters = (form: FilterForm) =>
  Boolean(form.job) || form.skills.length > 0 || Boolean(form.location.trim() || form.availability || form.years.trim() || form.salary.trim());
