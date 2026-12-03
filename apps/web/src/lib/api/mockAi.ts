import { AI_PLACEHOLDER } from "./types";
import type { AiCv, AiJobDraft, CreateCvInput, CvSuggestion, JobDraftInput, SeekerProfile } from "./types";

/**
 * Pretend AI output for the mock backend. Nothing here calls a model: it builds believable text from
 * what the seeker has on their profile or typed in the form, and puts "[add detail]" wherever it was
 * not told something, which is what the real helper does too.
 */

export const AI_VERSION = "2026-11-v2";
export const AI_TEXT =
  "Apptitude can use an AI helper to read your CV and suggest improvements, rewrite it, or write one for you. " +
  "Before anything is sent, phone numbers, email addresses and links are taken out. The result is only shown to you: " +
  "it is not saved and not shared with employers by this step. From this version, your profile may also be used to write " +
  "short summaries that employers see. You can stop using the helper at any time.";

export const AI_LIMITS = { review: 10, rewrite: 5, create: 5, jobdraft: 20, summary: 100, adminsummary: 500 } as const;
export type AiFeature = keyof typeof AI_LIMITS;

const PHONE = /(?:\+?\d[\s().-]?){9,}/;
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+|\b\w+\s+at\s+\w+\s+dot\s+\w+/i;
const LINK = /https?:\/\/|www\.|\b\w+\.(?:com|co\.ke|org|net|io)\b/i;
const HANDLE = /(?:^|\s)@\w{2,}|\b(?:ig|instagram|whatsapp|twitter|facebook|telegram)\s*[:@]\s*\S+/i;

/** What kind of contact detail a free-text field holds, or null. Used by the mock profile save. */
export function findContact(text: string): "phone number" | "email address" | "link" | "social media handle" | null {
  if (EMAIL.test(text)) return "email address";
  if (LINK.test(text)) return "link";
  if (PHONE.test(text)) return "phone number";
  if (HANDLE.test(text)) return "social media handle";
  return null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function monthYear(iso: string | null | undefined): string {
  if (!iso) return "";
  const [y, m] = iso.split("-");
  return `${MONTHS[Number(m) - 1] ?? ""} ${y}`.trim();
}
const datesOf = (start: string | null | undefined, end: string | null | undefined) =>
  start ? `${monthYear(start)} to ${end ? monthYear(end) : "Present"}` : AI_PLACEHOLDER;

/** Splits text into short sentences or lines. */
const pieces = (text: string) =>
  text
    .split(/\n|(?<=[.;])\s+/)
    .map((part) => part.replace(/^[-•*\s]+/, "").trim())
    .filter(Boolean);

const tidy = (text: string) => {
  const t = text.trim().replace(/\s+/g, " ");
  const sentence = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
};

/** Suggestions drawn from what is actually missing or thin on the profile. 1 to 12, most important first. */
export function buildReview(profile: SeekerProfile | undefined): CvSuggestion[] {
  const out: CvSuggestion[] = [];
  const p = profile;
  if (!p || p.summary.trim().length < 80) {
    out.push({
      area: "summary",
      problem: "The opening summary is missing or very short, so a reader learns little in the first few seconds.",
      suggested_fix: "Write two or three sentences: your trade, how long you have done it, and the one result you are proudest of.",
      priority: "high",
    });
  }
  const bare = p?.experience.filter((job) => job.description.trim().length < 40) ?? [];
  out.push({
    area: "experience",
    problem: bare.length > 0
      ? `${bare.length === 1 ? "One job has" : `${bare.length} jobs have`} no description of what you actually did.`
      : "Several bullet points describe duties but not results.",
    suggested_fix: "Start each point with a verb and add a number where you honestly can: people served, items handled, money counted, time saved.",
    priority: "high",
  });
  if (!p || p.skills.length < 5) {
    out.push({
      area: "skills",
      problem: "The skills list is short, so a search by skill may not find you.",
      suggested_fix: "List the tools and skills you really use, one per line, with the ones an employer asks for most at the top.",
      priority: "medium",
    });
  }
  if (!p || p.education.length === 0) {
    out.push({
      area: "education",
      problem: "No education or training is listed.",
      suggested_fix: "Add your highest qualification, the school and the year. Short courses and certificates count too.",
      priority: "medium",
    });
  }
  out.push({
    area: "language",
    problem: "A few sentences switch between past and present tense, and some words are repeated close together.",
    suggested_fix: "Use the past tense for finished jobs and the present tense only for the job you have now.",
    priority: "low",
  });
  out.push({
    area: "layout",
    problem: "Dates are written in more than one style.",
    suggested_fix: "Use one style everywhere, for example “Mar 2021 to Present”, and put the newest job first.",
    priority: "low",
  });
  out.push({
    area: "overall",
    problem: "The CV does not say what kind of job you want.",
    suggested_fix: "Add a one-line headline under your name, such as “Retail supervisor, five years in busy Nairobi shops”.",
    priority: "medium",
  });
  const rank = { high: 0, medium: 1, low: 2 } as const;
  return out.sort((a, b) => rank[a.priority] - rank[b.priority]);
}

/** The "improve my CV" result: the profile's own facts, tidied, with "[add detail]" where it has none. */
export function buildRewrite(profile: SeekerProfile | undefined, name: string, email: string, phone: string): Omit<AiCv, "usage"> {
  const p = profile;
  return {
    name,
    contact: { email, phone },
    summary: p?.summary.trim() ? tidy(p.summary.split(/(?<=[.!?])\s/).slice(0, 3).join(" ")) : AI_PLACEHOLDER,
    experience: (p?.experience ?? []).map((job) => ({
      title: job.title,
      company: job.company || AI_PLACEHOLDER,
      dates: datesOf(job.start, job.end),
      bullets: job.description.trim() ? pieces(job.description).slice(0, 10).map(tidy) : [AI_PLACEHOLDER],
    })),
    education: (p?.education ?? []).map((row) => ({
      qualification: row.qualification,
      school: row.school || AI_PLACEHOLDER,
      dates: row.start || row.end ? `${monthYear(row.start)}${row.start && row.end ? " to " : ""}${monthYear(row.end)}` : AI_PLACEHOLDER,
    })),
    skills: (p?.skills ?? []).map((skill) => skill.name),
  };
}

/** The "write my CV" result, from the form. The name is only copied across. */
export function buildCreate(input: CreateCvInput, email: string, phone: string): Omit<AiCv, "usage"> {
  const lines = input.history.split(/\n|;/).map((line) => line.trim()).filter(Boolean);
  const experience = lines.slice(0, 20).map((line) => {
    const years = line.match(/\b(19|20)\d{2}\b(?:\s*(?:-|–|to)\s*(?:\b(?:19|20)\d{2}\b|present|now|date))?/i);
    const dates = years ? years[0].replace(/\s*(-|–)\s*/, " to ").replace(/\b(now|date)\b/i, "Present") : AI_PLACEHOLDER;
    const rest = line.replace(years?.[0] ?? "", "").replace(/[,\s]+$/, "").replace(/^[,\s]+/, "").trim();
    const at = rest.match(/^(.*?)\s+(?:at|@|-|–)\s+(.*)$/i);
    const comma = rest.match(/^([^,]+),\s*([^,]+)(?:,\s*(.*))?$/);
    const title = (at?.[1] ?? comma?.[1] ?? rest.split(/ and | - /)[0]).trim() || AI_PLACEHOLDER;
    const company = at ? at[2].split(",")[0].trim() : comma ? comma[2].trim() : AI_PLACEHOLDER;
    const detail = at ? at[2].split(",").slice(1).join(",") : (comma?.[3] ?? "");
    return {
      title: title.charAt(0).toUpperCase() + title.slice(1),
      company: company || AI_PLACEHOLDER,
      dates,
      bullets: detail.trim() ? pieces(detail).slice(0, 10).map(tidy) : [AI_PLACEHOLDER],
    };
  });
  const education = (input.education ?? "")
    .split(/\n|;/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 10)
    .map((line) => {
      const year = line.match(/\b(19|20)\d{2}(?:\s*(?:-|–|to)\s*(?:19|20)\d{2})?/);
      const rest = line.replace(year?.[0] ?? "", "").replace(/[,\s]+$/, "").trim();
      const [qualification, school] = rest.split(/,| at /i).map((part) => part.trim());
      return { qualification: qualification || AI_PLACEHOLDER, school: school || AI_PLACEHOLDER, dates: year ? year[0].replace(/\s*(-|–)\s*/, " to ") : AI_PLACEHOLDER };
    });
  const lead = experience[0]?.title;
  const skills = input.skills.slice(0, 40);
  return {
    name: input.name.trim(),
    contact: { email, phone },
    summary: lead && lead !== AI_PLACEHOLDER && skills.length >= 2 ? `${lead} with experience in ${skills.slice(0, 3).join(", ")}.` : AI_PLACEHOLDER,
    experience,
    education,
    skills,
  };
}

/** The biggest figure of pay written as "KES 40,000 to 60,000" or "40k". Null when the notes have no pay. */
function payFigure(pay: string): number | null {
  const figures = [...pay.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(k)?/gi)]
    .map((m) => Number(m[1].replace(/,/g, "")) * (m[2] ? 1000 : 1))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (figures.length === 0) return null;
  return Math.min(10_000_000, Math.round(Math.max(...figures)));
}

/**
 * The "draft with AI" result for the mock. It uses only what the notes say: no pay, benefits or
 * requirements are added, `salary_max` is a figure from the pay note or null, and "[add detail]" stands
 * wherever the notes give nothing (the place, the working hours).
 */
export function buildJobDraft(input: JobDraftInput): Omit<AiJobDraft, "usage"> {
  const role = input.role.trim().replace(/\s+/g, " ");
  const duties = pieces(input.duties).slice(0, 15).map(tidy);
  const musts = (input.must_haves ?? "")
    .split(/[,;\n]/)
    .map((part) => part.replace(/^[-•*\s]+/, "").trim())
    .filter(Boolean);
  const years = /(\d+(?:\.\d)?)\s*\+?\s*years?/i.exec(input.must_haves ?? "");
  const skills = musts
    .filter((m) => !/year/i.test(m) && !/\d/.test(m) && m.split(/\s+/).length <= 4 && m.length <= 80)
    .slice(0, 20)
    .map((m) => ({ name: m.toLowerCase(), min_years: 0 }));
  const hoursKnown = /\b(hours?|shifts?|full[- ]time|part[- ]time|weekends?|monday|days?)\b/i.test(`${input.duties} ${input.must_haves ?? ""}`);
  const lines = [`We are looking for a ${role.charAt(0).toLowerCase()}${role.slice(1)}.`, "", "What you will do:", ...duties.map((d) => `- ${d}`)];
  if (musts.length > 0) lines.push("", "What we are looking for:", ...musts.map((m) => `- ${tidy(m)}`));
  if (!hoursKnown) lines.push("", `Working hours: ${AI_PLACEHOLDER}`);
  const location = (input.location ?? "").trim();
  const description = lines.join("\n");
  const placeholders: AiJobDraft["placeholders"] = [];
  if (!location) placeholders.push("location");
  if (description.includes(AI_PLACEHOLDER)) placeholders.push("description");
  return {
    title: role.charAt(0).toUpperCase() + role.slice(1),
    description,
    location: location || AI_PLACEHOLDER,
    min_experience_years: years ? Number(years[1]) : 0,
    salary_max: input.pay ? payFigure(input.pay) : null,
    skills,
    placeholders,
  };
}
