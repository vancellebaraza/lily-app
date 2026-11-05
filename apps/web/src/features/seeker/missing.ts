import type { SeekerProfile } from "@/lib/api/types";

export type ProfileItem = { key: string; label: string };

/**
 * The eight things a profile is scored on, in the order of docs/plan.md section 10 (headline 10,
 * summary 15, location 10, expected salary 5, skills 20, experience 20, education 10, CV 10).
 */
export const PROFILE_ITEMS: readonly (ProfileItem & { done: (p: SeekerProfile) => boolean })[] = [
  { key: "headline", label: "Headline", done: (p) => p.headline.trim() !== "" },
  { key: "summary", label: "Summary", done: (p) => p.summary.trim() !== "" },
  { key: "location", label: "Location", done: (p) => p.location.trim() !== "" },
  { key: "salary", label: "Expected salary", done: (p) => p.expected_salary != null },
  { key: "skills", label: "Skills", done: (p) => p.skills.length > 0 },
  { key: "experience", label: "Work history", done: (p) => p.experience.length > 0 },
  { key: "education", label: "Education", done: (p) => p.education.length > 0 },
  { key: "cv", label: "CV", done: (p) => p.cv !== null },
];

/** What is still empty. This only picks the words to show: the percent always comes from the API. */
export function missingItems(profile: SeekerProfile): ProfileItem[] {
  return PROFILE_ITEMS.filter((item) => !item.done(profile)).map(({ key, label }) => ({ key, label }));
}

/** How many of the eight are filled in ("3 of 8 done"). */
export function doneCount(profile: SeekerProfile): number {
  return PROFILE_ITEMS.length - missingItems(profile).length;
}
