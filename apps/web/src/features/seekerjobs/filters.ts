import type { JobBrowseParams } from "@/lib/api";
import { JOB_BROWSE_LIMITS } from "@/lib/api";

/** What the browse form holds. Plain strings, so half-typed text is not lost. */
export type BrowseForm = { q: string; location: string; skill: string };
export const EMPTY_BROWSE: BrowseForm = { q: "", location: "", skill: "" };

/** A skill as the API matches it: whole name, any case. We trim and squash spaces. */
export const cleanSkill = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
const clean = (value: string | null, max: number) => (value ?? "").trim().replace(/\s+/g, " ").slice(0, max);

/** Reads the address bar. Anything too long is cut, not sent. */
export function formFromQuery(query: URLSearchParams): BrowseForm {
  return {
    q: clean(query.get("q"), JOB_BROWSE_LIMITS.q),
    location: clean(query.get("location"), JOB_BROWSE_LIMITS.location),
    skill: cleanSkill(clean(query.get("skill"), JOB_BROWSE_LIMITS.skill)),
  };
}

/** Writes the address bar, leaving out what is empty. */
export function queryFromForm(form: BrowseForm): string {
  const query = new URLSearchParams();
  if (form.q.trim()) query.set("q", form.q.trim());
  if (form.location.trim()) query.set("location", form.location.trim());
  if (cleanSkill(form.skill)) query.set("skill", cleanSkill(form.skill));
  return query.toString();
}

/** What goes to the API: only the filters that have something in them. */
export function paramsFromForm(form: BrowseForm): JobBrowseParams {
  const params: JobBrowseParams = {};
  if (form.q.trim()) params.q = form.q.trim();
  if (form.location.trim()) params.location = form.location.trim();
  if (cleanSkill(form.skill)) params.skill = cleanSkill(form.skill);
  return params;
}

export const hasFilters = (form: BrowseForm) => Object.keys(paramsFromForm(form)).length > 0;

export type BrowseErrors = Partial<Record<keyof BrowseForm, string>>;

/** The API's own limits, said before the request. */
export function checkForm(form: BrowseForm): BrowseErrors {
  const errors: BrowseErrors = {};
  const tooLong = (max: number) => `Use ${max} characters or fewer.`;
  if (form.q.trim().length > JOB_BROWSE_LIMITS.q) errors.q = tooLong(JOB_BROWSE_LIMITS.q);
  if (form.location.trim().length > JOB_BROWSE_LIMITS.location) errors.location = tooLong(JOB_BROWSE_LIMITS.location);
  if (cleanSkill(form.skill).length > JOB_BROWSE_LIMITS.skill) errors.skill = tooLong(JOB_BROWSE_LIMITS.skill);
  return errors;
}
