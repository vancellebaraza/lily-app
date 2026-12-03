import { z } from "zod";
import { FIELD_LIMITS, PROFILE_LIMITS } from "@/lib/api/types";
import type { SeekerProfile, SeekerProfileInput } from "@/lib/api/types";

/**
 * The form keeps every input as text, because that is what inputs give us.
 * `toInput` turns the text into the numbers and nulls the API expects.
 */

const L = FIELD_LIMITS;
const tooLong = (max: number) => `Use ${max} characters or fewer.`;
const yearsMessage = `Enter years from 0 to ${L.yearsMax}, with at most one decimal.`;

const skill = z.object({
  name: z.string().trim().min(1, "Enter a skill.").max(L.skillName, tooLong(L.skillName)),
  years: z
    .string()
    .trim()
    .regex(/^\d{1,2}(\.\d)?$/, yearsMessage)
    .refine((value) => Number(value) <= L.yearsMax, yearsMessage),
});

/** One skill, as the tag input checks it before adding a chip. */
export const skillSchema = skill;

const endAfterStart = (row: { start?: string; end?: string }) =>
  !row.start || !row.end || row.end >= row.start;
const endMessage = { path: ["end"], message: "The end date must be after the start." };

const experience = z
  .object({
    company: z.string().trim().min(1, "Enter the company.").max(L.company, tooLong(L.company)),
    title: z.string().trim().min(1, "Enter the job title.").max(L.title, tooLong(L.title)),
    start: z.string().min(1, "Choose a date."),
    end: z.string(),
    description: z.string().max(L.description, tooLong(L.description)),
  })
  .refine(endAfterStart, endMessage);

const education = z
  .object({
    school: z.string().trim().min(1, "Enter the school.").max(L.school, tooLong(L.school)),
    qualification: z
      .string()
      .trim()
      .min(1, "Enter the qualification.")
      .max(L.qualification, tooLong(L.qualification)),
    start: z.string(),
    end: z.string(),
  })
  .refine(endAfterStart, endMessage);

const tooMany = (key: keyof typeof PROFILE_LIMITS) =>
  `You can add up to ${PROFILE_LIMITS[key]} here.`;

export const profileSchema = z.object({
  headline: z.string().max(L.headline, tooLong(L.headline)),
  summary: z.string().max(L.summary, tooLong(L.summary)),
  location: z.string().max(L.location, tooLong(L.location)),
  expected_salary: z
    .string()
    .trim()
    .refine(
      (value) => value === "" || (/^\d+$/.test(value) && Number(value) <= L.salaryMax),
      `Enter a whole number of shillings, up to ${L.salaryMax.toLocaleString("en-US")}.`,
    ),
  availability: z.enum(["now", "1_month", "3_months"], { error: "Choose when you can start." }),
  skills: z
    .array(skill)
    .max(PROFILE_LIMITS.skills, tooMany("skills"))
    .superRefine((rows, ctx) => {
      // The server keeps skill names in lower case and refuses repeats.
      const seen = new Set<string>();
      rows.forEach((row, index) => {
        const key = row.name.trim().toLowerCase();
        if (key && seen.has(key)) {
          ctx.addIssue({ code: "custom", path: [index, "name"], message: "You already added this skill." });
        }
        seen.add(key);
      });
    }),
  experience: z.array(experience).max(PROFILE_LIMITS.experience, tooMany("experience")),
  education: z.array(education).max(PROFILE_LIMITS.education, tooMany("education")),
});

export type ProfileFormValues = z.infer<typeof profileSchema>;

export function toFormValues(profile: SeekerProfile | SeekerProfileInput): ProfileFormValues {
  return {
    headline: profile.headline,
    summary: profile.summary,
    location: profile.location,
    expected_salary: profile.expected_salary == null ? "" : String(profile.expected_salary),
    availability: profile.availability,
    skills: profile.skills.map((item) => ({ name: item.name, years: String(item.years) })),
    experience: profile.experience.map((item) => ({ ...item, end: item.end ?? "" })),
    education: profile.education.map((item) => ({
      ...item,
      start: item.start ?? "",
      end: item.end ?? "",
    })),
  };
}

const orNull = (value: string) => (value === "" ? null : value);

export function toInput(values: ProfileFormValues): SeekerProfileInput {
  const salary = values.expected_salary.trim();
  return {
    headline: values.headline.trim(),
    summary: values.summary.trim(),
    location: values.location.trim(),
    expected_salary: salary === "" ? null : Number(salary),
    availability: values.availability,
    skills: values.skills.map((item) => ({ name: item.name.trim(), years: Number(item.years) })),
    experience: values.experience.map((item) => ({
      company: item.company.trim(),
      title: item.title.trim(),
      start: item.start,
      end: orNull(item.end),
      description: item.description.trim(),
    })),
    education: values.education.map((item) => ({
      school: item.school.trim(),
      qualification: item.qualification.trim(),
      // The contract says these are optional but not that null is accepted, so leave them out.
      ...(item.start === "" ? {} : { start: item.start }),
      ...(item.end === "" ? {} : { end: item.end }),
    })),
  };
}

/** A plain sentence about what would raise the server's score, based on what is saved now. */
export function improveHint(profile: SeekerProfile): string {
  if (profile.completeness >= 100) return "Your profile is complete.";
  const missing: string[] = [];
  if (!profile.headline.trim()) missing.push("a headline");
  if (!profile.summary.trim()) missing.push("a short summary");
  if (!profile.location.trim()) missing.push("your location");
  if (profile.skills.length === 0) missing.push("your skills");
  if (profile.experience.length === 0) missing.push("your work experience");
  if (profile.education.length === 0) missing.push("your education");
  if (profile.expected_salary == null) missing.push("the pay you expect");
  if (!profile.cv) missing.push("your CV");
  if (missing.length === 0) return "Your details are filled in.";
  const list =
    missing.length === 1
      ? missing[0]
      : `${missing.slice(0, -1).join(", ")} and ${missing[missing.length - 1]}`;
  return `Add ${list} to raise this.`;
}
