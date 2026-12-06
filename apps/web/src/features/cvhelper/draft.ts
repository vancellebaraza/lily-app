import { z } from "zod";
import { AI_PLACEHOLDER, FIELD_LIMITS, PROFILE_LIMITS } from "@/lib/api/types";
import type { AiCv, SeekerProfile, SeekerProfileInput } from "@/lib/api/types";
import { parseDates } from "./dates";

/**
 * The editable copy of a rewritten or new CV, shaped like the profile so it can be saved as one:
 * dates are real dates, bullets are one text with a line per point, and every skill has years.
 * Nothing in it is invented here. Where the AI wrote "[add detail]" the text stays, and the screen
 * will not let it be applied until the seeker has replaced it.
 */
export type DraftValues = {
  summary: string;
  experience: { title: string; company: string; start: string; end: string; description: string; datesText: string; approx: boolean }[];
  education: { qualification: string; school: string; start: string; end: string; datesText: string; approx: boolean }[];
  skills: { name: string; years: string }[];
};

/** Any "[add ...]" marker. The AI writes exactly "[add detail]", but a nearby wording is still a gap. */
const MARKER = /\[add [^\]]*\]/i;
export const hasPlaceholder = (text: string | undefined | null) => Boolean(text && MARKER.test(text));

export function fromAi(cv: AiCv, profile: SeekerProfile | undefined): DraftValues {
  const known = new Map((profile?.skills ?? []).map((skill) => [skill.name.trim().toLowerCase(), skill.years]));
  return {
    summary: cv.summary,
    experience: cv.experience.map((job) => {
      const dates = parseDates(job.dates);
      return {
        title: job.title,
        company: job.company,
        start: dates.start,
        end: dates.end,
        description: job.bullets.join("\n"),
        datesText: job.dates,
        approx: dates.approx,
      };
    }),
    education: cv.education.map((row) => {
      const dates = parseDates(row.dates);
      return { qualification: row.qualification, school: row.school, start: dates.start, end: dates.end, datesText: row.dates, approx: dates.approx };
    }),
    skills: cv.skills.map((name) => {
      const years = known.get(name.trim().toLowerCase());
      return { name, years: years === undefined ? "" : String(years) };
    }),
  };
}

const L = FIELD_LIMITS;
const tooLong = (max: number) => `Use ${max.toLocaleString("en-US")} characters or fewer.`;
const endAfterStart = (row: { start: string; end: string }) => !row.start || !row.end || row.end >= row.start;
const endMessage = { path: ["end"], message: "The end date must be after the start." };
const yearsMessage = `Enter the years you have used this skill, from 0 to ${L.yearsMax}, with at most one decimal.`;

export const draftSchema = z.object({
  summary: z.string().max(L.summary, tooLong(L.summary)),
  experience: z
    .array(
      z
        .object({
          title: z.string().trim().min(1, "Enter the job title.").max(L.title, tooLong(L.title)),
          company: z.string().trim().min(1, "Enter the company.").max(L.company, tooLong(L.company)),
          start: z.string().min(1, "Choose the start date."),
          end: z.string(),
          description: z.string().max(L.description, `This is too long for your profile, which holds ${L.description.toLocaleString("en-US")} characters per job. Shorten it.`),
          datesText: z.string(),
          approx: z.boolean(),
        })
        .refine(endAfterStart, endMessage),
    )
    .max(PROFILE_LIMITS.experience, `Your profile holds up to ${PROFILE_LIMITS.experience} jobs. Remove some.`),
  education: z
    .array(
      z
        .object({
          qualification: z.string().trim().min(1, "Enter the qualification.").max(L.qualification, tooLong(L.qualification)),
          school: z.string().trim().min(1, "Enter the school.").max(L.school, tooLong(L.school)),
          start: z.string(),
          end: z.string(),
          datesText: z.string(),
          approx: z.boolean(),
        })
        .refine(endAfterStart, endMessage),
    )
    .max(PROFILE_LIMITS.education, `Your profile holds up to ${PROFILE_LIMITS.education} schools. Remove some.`),
  skills: z
    .array(
      z.object({
        name: z.string().trim().min(1, "Enter a skill.").max(L.skillName, tooLong(L.skillName)),
        years: z
          .string()
          .trim()
          .regex(/^\d{1,2}(\.\d)?$/, yearsMessage)
          .refine((value) => Number(value) <= L.yearsMax, yearsMessage),
      }),
    )
    .max(PROFILE_LIMITS.skills, `Your profile holds up to ${PROFILE_LIMITS.skills} skills. Remove some.`)
    .superRefine((rows, ctx) => {
      const seen = new Set<string>();
      rows.forEach((row, index) => {
        const key = row.name.trim().toLowerCase();
        if (key && seen.has(key)) ctx.addIssue({ code: "custom", path: [index, "name"], message: "You already have this skill." });
        seen.add(key);
      });
    }),
});

/** A place in the draft that still holds "[add detail]": its form path and a name a person would use. */
export type Gap = { path: string; label: string };

export function gapsIn(values: DraftValues): Gap[] {
  const out: Gap[] = [];
  if (hasPlaceholder(values.summary)) out.push({ path: "summary", label: "Summary" });
  values.experience.forEach((job, i) => {
    const n = i + 1;
    if (hasPlaceholder(job.title)) out.push({ path: `experience.${i}.title`, label: `Job ${n}: job title` });
    if (hasPlaceholder(job.company)) out.push({ path: `experience.${i}.company`, label: `Job ${n}: company` });
    if (hasPlaceholder(job.description)) out.push({ path: `experience.${i}.description`, label: `Job ${n}: what you did` });
  });
  values.education.forEach((row, i) => {
    const n = i + 1;
    if (hasPlaceholder(row.qualification)) out.push({ path: `education.${i}.qualification`, label: `Education ${n}: qualification` });
    if (hasPlaceholder(row.school)) out.push({ path: `education.${i}.school`, label: `Education ${n}: school` });
  });
  values.skills.forEach((skill, i) => {
    if (hasPlaceholder(skill.name)) out.push({ path: `skills.${i}.name`, label: `Skill ${i + 1}` });
  });
  return out;
}

/**
 * The whole profile to save: this CV's summary, jobs, education and skills laid over what is already
 * there. The headline, place, pay and start time are kept as they are, because the CV helper does not
 * produce them.
 */
export function toProfileInput(values: DraftValues, profile: SeekerProfile | undefined): SeekerProfileInput {
  return {
    headline: profile?.headline ?? "",
    summary: values.summary.trim(),
    location: profile?.location ?? "",
    expected_salary: profile?.expected_salary ?? null,
    availability: profile?.availability ?? "now",
    skills: values.skills.map((skill) => ({ name: skill.name.trim(), years: Number(skill.years) })),
    experience: values.experience.map((job) => ({
      company: job.company.trim(),
      title: job.title.trim(),
      start: job.start,
      end: job.end === "" ? null : job.end,
      description: job.description
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .join("\n"),
    })),
    education: values.education.map((row) => ({
      school: row.school.trim(),
      qualification: row.qualification.trim(),
      ...(row.start === "" ? {} : { start: row.start }),
      ...(row.end === "" ? {} : { end: row.end }),
    })),
  };
}

export { AI_PLACEHOLDER };
