import type { Job, JobBrowseParams, PublicJob } from "./types";

/**
 * Pieces of the pretend public job board and applications: a few made-up open jobs so the board is
 * not empty on a first look, and the matching rules of `GET /jobs`. The routes themselves are in mock.ts.
 */

/** A pretend application. The seeker's id and the job's id, nothing else the contract does not show. */
export type MockApplication = { id: string; seeker_id: string; job_id: string; status: "submitted" | "reviewed" | "rejected"; created_at: string };

/** A job on the board with the employer it belongs to. Seeded ones belong to made-up approved employers. */
export type BoardJob = { job: Job; employer_id: string; company_name: string | null; seeded: boolean };

const seeded = (n: number, company: string, over: Partial<Job> & Pick<Job, "title" | "description" | "created_at">): BoardJob => ({
  employer_id: `00000000-0000-4000-8500-${String(n).padStart(12, "0")}`,
  company_name: company,
  seeded: true,
  job: {
    id: `00000000-0000-4000-9500-${String(n).padStart(12, "0")}`,
    location: "",
    min_experience_years: 0,
    salary_max: null,
    status: "open",
    skills: [],
    applicant_count: 0,
    updated_at: over.created_at,
    ...over,
  },
});

/** Open jobs from made-up employers. They are read only: no employer can change or close them. */
export const SEED_BOARD_JOBS: readonly BoardJob[] = [
  seeded(1, "Kijani Fresh Grocers", {
    title: "Shop assistant",
    description: "Serve customers, stock the shelves and keep the shop tidy.\nWe train you on the till in your first week.",
    location: "Nairobi",
    salary_max: 28000,
    min_experience_years: 1,
    skills: [{ name: "customer service", min_years: 1 }, { name: "cash handling", min_years: 0 }],
    created_at: "2026-11-05T08:00:00.000Z",
  }),
  seeded(2, "Pwani Couriers", {
    title: "Delivery rider",
    description: "Deliver parcels across Mombasa island and Nyali.\nYou bring a valid licence; we provide the motorbike and fuel card.",
    location: "Mombasa",
    salary_max: 35000,
    min_experience_years: 2,
    skills: [{ name: "riding", min_years: 2 }, { name: "navigation", min_years: 1 }],
    created_at: "2026-11-03T10:30:00.000Z",
  }),
  seeded(3, "Nairobi Data Works", {
    title: "Junior accountant",
    description: "Prepare monthly accounts for small business clients, reconcile bank statements and help with VAT returns.",
    location: "Nairobi",
    salary_max: 65000,
    min_experience_years: 2,
    skills: [{ name: "excel", min_years: 2 }, { name: "bookkeeping", min_years: 2 }, { name: "vat", min_years: 1 }],
    created_at: "2026-11-01T09:15:00.000Z",
  }),
  seeded(4, "Rift Solar", {
    title: "Solar installer",
    description: "Install and test rooftop solar systems for homes and small businesses around Nakuru.",
    location: "Nakuru",
    salary_max: 48000,
    min_experience_years: 3,
    skills: [{ name: "electrical wiring", min_years: 3 }, { name: "safety", min_years: 1 }],
    created_at: "2026-10-28T07:45:00.000Z",
  }),
  seeded(5, "Lakeview Academy", {
    title: "Primary school teacher",
    description: "Teach Class 4 maths and English. A TSC number is an advantage but not required.",
    location: "Kisumu",
    salary_max: 40000,
    min_experience_years: 1,
    skills: [{ name: "teaching", min_years: 1 }],
    created_at: "2026-10-22T11:00:00.000Z",
  }),
  seeded(6, "Mara Safari Lodge", {
    title: "Front desk receptionist",
    description: "Greet guests, take bookings by phone and email, and manage check-in and check-out.",
    location: "Narok",
    min_experience_years: 0,
    skills: [{ name: "customer service", min_years: 0 }, { name: "english", min_years: 0 }],
    created_at: "2026-10-15T08:30:00.000Z",
  }),
];

/** The word as the search sees it: lower case, with a plural or common ending taken off. */
function stem(word: string): string {
  const w = word.toLowerCase();
  for (const end of ["ing", "ers", "er", "ed", "es", "s"]) {
    if (w.length > end.length + 2 && w.endsWith(end)) return w.slice(0, -end.length);
  }
  return w;
}

const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * `q`: every word must match a word of the title, ignoring endings ("riders" finds "Delivery rider").
 * `location`: contains, any case. `skill`: one skill name, any case, whole name. All of them must hold.
 */
export function matchesBrowse(job: Job, params: JobBrowseParams): boolean {
  if (params.q) {
    const title = words(job.title).map(stem);
    if (!words(params.q).every((word) => title.some((t) => t === stem(word) || t.startsWith(stem(word))))) return false;
  }
  if (params.location && !job.location.toLowerCase().includes(params.location.trim().toLowerCase())) return false;
  if (params.skill && !job.skills.some((skill) => skill.name === params.skill!.trim().toLowerCase())) return false;
  return true;
}

/** The public shape: no status, no applicant count, no employer id. */
export function toPublic(entry: BoardJob): PublicJob {
  const { job } = entry;
  return {
    id: job.id,
    title: job.title,
    location: job.location,
    salary_max: job.salary_max,
    min_experience_years: job.min_experience_years,
    skills: job.skills,
    created_at: job.created_at,
    company_name: entry.company_name ?? "",
  };
}

/** Newest first, then by id, like the contract's keyset order. */
export const newestFirst = <T extends { created_at: string; id: string }>(a: T, b: T) =>
  b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id);
