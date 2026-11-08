import type { SearchResult } from "@/lib/api";
import { formatKes } from "@/lib/format";
import type { FilterForm } from "./filters";
import { availabilityLabel } from "./labels";

/**
 * Why a candidate ranked where they did, in plain words. Built from what the API returned plus what the
 * employer asked for. It never claims a maximum for any part, because the API does not publish one.
 */
export function reasonsFor(result: SearchResult, filters: FilterForm): string[] {
  const out: string[] = [];
  const asked = filters.skills;
  if (asked.length > 0) {
    const matched = result.match.matched_skills;
    if (matched.length === asked.length) {
      out.push(asked.length === 1 ? `Has the skill you asked for: ${matched[0]}` : `Has all ${asked.length} skills you asked for`);
    } else if (matched.length > 0) {
      const missing = asked.filter((skill) => !matched.includes(skill));
      out.push(`Has ${matched.length} of the ${asked.length} skills you asked for`);
      out.push(`Does not list: ${missing.join(", ")}`);
    }
  }

  const years = result.years_experience;
  const minYears = filters.years.trim() ? Number(filters.years) : null;
  if (minYears !== null && Number.isFinite(minYears) && minYears > 0) {
    out.push(
      years >= minYears
        ? `${years} ${years === 1 ? "year" : "years"} of experience, meeting your ${minYears}+`
        : `${years} ${years === 1 ? "year" : "years"} of experience, under the ${minYears} you asked for`,
    );
  }

  if (filters.location.trim()) out.push(`Based in ${result.location}`);

  const maxSalary = filters.salary.trim() ? Number(filters.salary.replace(/[,\s]/g, "")) : null;
  if (maxSalary !== null && Number.isFinite(maxSalary)) {
    out.push(
      result.expected_salary === null
        ? "Has not said what they expect to be paid"
        : `Expects ${formatKes(result.expected_salary)}, within your ${formatKes(maxSalary)}`,
    );
  }

  if (filters.availability) out.push(availabilityLabel(result.availability));

  out.push(`Profile is ${result.completeness}% complete`);
  return out;
}

/** The score as a short word for people who do not read numbers first. */
export function fitWord(score: number): string {
  if (score >= 80) return "Strong match";
  if (score >= 60) return "Good match";
  if (score >= 40) return "Some match";
  return "Weak match";
}

/** Points each part gave, for the "how this score adds up" list. Zero parts are left out. */
export function breakdownOf(result: SearchResult): { label: string; points: number }[] {
  const m = result.match;
  return [
    { label: "Skills", points: m.skills },
    { label: "Experience", points: m.experience },
    { label: "Place", points: m.location },
    { label: "Pay", points: m.salary },
    { label: "Profile", points: m.quality },
  ].filter((row) => row.points > 0);
}
