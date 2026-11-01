import { z } from "zod";
import { PROFILE_LIMITS } from "@/lib/api/types";
import type { SeekerProfile, SeekerProfileInput } from "@/lib/api/types";

/**
 * The form keeps every input as text, because that is what inputs give us.
 * `toInput` turns the text into the numbers and nulls the API expects.
 */

const date = z.string().min(1, "Choose a date.");
const optionalDate = z.string();

const wholeNumber = (min: number, max: number, message: string) =>
  z
    .string()
    .trim()
    .regex(/^\d+$/, message)
    .refine((value) => Number(value) >= min && Number(value) <= max, message);

const skill = z.object({
  name: z.string().trim().min(1, "Enter a skill."),
  years: wholeNumber(0, 60, "Enter years from 0 to 60."),
});

const experience = z
  .object({
    company: z.string().trim().min(1, "Enter the company."),
    title: z.string().trim().min(1, "Enter the job title."),
    start: date,
    end: optionalDate,
    description: z.string(),
  })
  .refine((row) => !row.end || row.end >= row.start, {
    path: ["end"],
    message: "The end date must be after the start.",
  });

const education = z
  .object({
    school: z.string().trim().min(1, "Enter the school."),
    qualification: z.string(),
    start: date,
    end: optionalDate,
  })
  .refine((row) => !row.end || row.end >= row.start, {
    path: ["end"],
    message: "The end date must be after the start.",
  });

const tooMany = (key: keyof typeof PROFILE_LIMITS) =>
  `You can add up to ${PROFILE_LIMITS[key]} here.`;

export const profileSchema = z.object({
  headline: z.string(),
  summary: z.string(),
  location: z.string(),
  expected_salary: z
    .string()
    .trim()
    .refine((value) => value === "" || /^\d+$/.test(value), "Enter a whole number of shillings."),
  availability: z.enum(["now", "1_month", "3_months"], { error: "Choose when you can start." }),
  skills: z.array(skill).max(PROFILE_LIMITS.skills, tooMany("skills")),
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
    education: profile.education.map((item) => ({ ...item, end: item.end ?? "" })),
  };
}

export function toInput(values: ProfileFormValues): SeekerProfileInput {
  const salary = values.expected_salary.trim();
  return {
    headline: values.headline.trim(),
    summary: values.summary.trim(),
    location: values.location.trim(),
    ...(salary === "" ? {} : { expected_salary: Number(salary) }),
    availability: values.availability,
    skills: values.skills.map((item) => ({ name: item.name.trim(), years: Number(item.years) })),
    experience: values.experience.map((item) => ({
      company: item.company.trim(),
      title: item.title.trim(),
      start: item.start,
      end: item.end === "" ? null : item.end,
      description: item.description.trim(),
    })),
    education: values.education.map((item) => ({
      school: item.school.trim(),
      qualification: item.qualification.trim(),
      start: item.start,
      end: item.end === "" ? null : item.end,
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
  if (missing.length === 0) return "Keep your details up to date to raise this.";
  const list =
    missing.length === 1
      ? missing[0]
      : `${missing.slice(0, -1).join(", ")} and ${missing[missing.length - 1]}`;
  return `Add ${list} to raise this.`;
}
