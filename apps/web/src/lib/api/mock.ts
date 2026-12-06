import { ANNOUNCEMENT_LIMITS, CHAT_MESSAGE_MAX, COMPANY_LIMITS, CV_MAX_BYTES, JOB_BROWSE_LIMITS, CV_TYPES, FIELD_LIMITS, PHOTO_MAX_BYTES, PROFILE_LIMITS, REASON_MAX } from "./types";
import type {
  AdminPayment,
  AiJobDraft,
  Approval,
  Job,
  JobSummary,
  Availability,
  Candidate,
  CompanyProfile,
  Decision,
  ErrorBody,
  FailureCode,
  PaymentState,
  Role,
  SearchResult,
  SeekerProfile,
  SeekerProfileInput,
  User,
} from "./types";
import { ADMIN_PAYMENT_FILTERS, SEARCH_LIMITS } from "./types";
import { normalisePhone } from "../format";
import { AI_LIMITS, AI_TEXT, AI_VERSION, buildCreate, buildJobDraft, buildReview, buildRewrite, findContact } from "./mockAi";
import { checkDraftNotes, checkJob, normaliseJob } from "./mockJobs";
import { buildEmployerSummary, maskPhone, SEED_ADMIN_PAYMENTS } from "./mockAdmin";
import { historyEmployers, historyPayments } from "./mockHistory";
import { buildAiSummary, buildWhy, fingerprint, SEED_NOT_AGREED } from "./mockMatch";
import { matchesBrowse, newestFirst, SEED_BOARD_JOBS, toPublic } from "./mockBoard";
import type { BoardJob, MockApplication } from "./mockBoard";
import type { AiFeature } from "./mockAi";
import type { FetchLike } from "./client";

/**
 * A stand-in for the backend that follows the contract: same paths, statuses and error shapes.
 * It is only used when NEXT_PUBLIC_API_MODE is "mock". The accounts below are fake.
 */

/**
 * `created_at` and the three approval fields are what the admin screens read. Accounts saved in the
 * browser before they existed have none, and get the defaults in `withDefaults`.
 */
type StoredUser = User & {
  password: string;
  created_at?: string;
  approval_reason?: string | null;
  approval_decided_at?: string | null;
  /** False: a superadmin disabled this admin. They cannot log in and their session stops working. */
  is_active?: boolean;
  /** Set when a superadmin removed this admin. The row stays, like the real one, so the email stays taken. */
  removed_at?: string | null;
};

/** Where the fake accounts and the fake session cookie live. Tests pass an in-memory one. */
export type MockStore = {
  loadUsers(): StoredUser[] | null;
  saveUsers(users: StoredUser[]): void;
  getSession(): string | null;
  setSession(userId: string | null): void;
  loadProfiles(): Record<string, SeekerProfile>;
  saveProfiles(profiles: Record<string, SeekerProfile>): void;
  loadCompanies(): Record<string, CompanyProfile>;
  saveCompanies(companies: Record<string, CompanyProfile>): void;
  /** The fake payment table and the fake unlocks (employer id to candidate ids). Both live on the "server". */
  loadPayments(): Record<string, MockPayment>;
  savePayments(payments: Record<string, MockPayment>): void;
  loadUnlocks(): Record<string, string[]>;
  saveUnlocks(unlocks: Record<string, string[]>): void;
  /** The fake AI helper's memory: who agreed to what, what each person has used this month, and the demo switch. */
  loadAi(): AiState;
  saveAi(state: AiState): void;
  /** The fake jobs table: employer id to that employer's jobs, oldest first. */
  loadJobs(): Record<string, Job[]>;
  saveJobs(jobs: Record<string, Job[]>): void;
  /** The fake applications table, oldest first. Seekers and employers read the same one. */
  loadApplications(): MockApplication[];
  saveApplications(applications: MockApplication[]): void;
  /** The fake announcements table and who has read what (seeker id to announcement ids). */
  loadAnnouncements(): MockAnnouncements;
  saveAnnouncements(state: MockAnnouncements): void;
  /** The fake staff chat: threads, messages (oldest first) and when each person last read each thread. */
  loadChat(): MockChat;
  saveChat(state: MockChat): void;
};

export type MockChatThread = { id: string; kind: "direct" | "all_admins"; admin_id: string | null };
export type MockChatMessage = { id: string; thread_id: string; sender_id: string; body: string; created_at: string };
export type MockChat = { threads: MockChatThread[]; messages: MockChatMessage[]; reads: Record<string, Record<string, string>>; seeded?: boolean };
const EMPTY_CHAT: MockChat = { threads: [], messages: [], reads: {} };

export type MockAnnouncement = { id: string; author_id: string; title: string; body: string; created_at: string; removed_at: string | null };
export type MockAnnouncements = { items: MockAnnouncement[]; reads: Record<string, string[]>; seeded?: boolean };
const EMPTY_ANNOUNCEMENTS: MockAnnouncements = { items: [], reads: {} };

export type AiState = {
  consent: Record<string, { version: string; at: string }>;
  /** user id, then "YYYY-MM:feature", then how many succeeded. */
  used: Record<string, Record<string, number>>;
  /** Forces one failure on every AI call (see AI_MODES), or "" for normal behaviour. */
  mode: string;
  /** Pretend cache of candidate summaries: "employer:candidate:job" to what the AI was sent. */
  summarised?: Record<string, string>;
};
export const EMPTY_AI: AiState = { consent: {}, used: {}, mode: "" };
export const AI_MODES = ["", "consent", "limit", "busy", "disabled", "budget", "unavailable", "error", "bad_output"] as const;

/** What the fake provider will do with a payment, decided by the last digit of the phone (see `planFor`). */
export type MockPayment = {
  id: string;
  employer_id: string;
  candidate_id: string;
  phone: string;
  created_at: number;
  expires_at: number;
  /** When the fake provider answers, and with what. Null: it never answers before the payment expires. */
  settle_at: number | null;
  outcome: "succeeded" | FailureCode | "needs_review" | null;
  status: PaymentState;
  failure_code: FailureCode | null;
};

export const DEMO_PASSWORD = "lily-demo-1234";

const EPOCH = "2026-01-01T00:00:00.000Z";

function seed(
  id: string,
  email: string,
  full_name: string,
  phone: string,
  role: Role,
  approval_status: User["approval_status"],
  created_at = EPOCH,
): StoredUser {
  return {
    id,
    email,
    full_name,
    phone,
    role,
    email_verified: true,
    approval_status,
    password: DEMO_PASSWORD,
    created_at,
    approval_reason: null,
    approval_decided_at: approval_status === "approved" ? "2026-10-21T09:00:00.000Z" : null,
    is_active: true,
    removed_at: null,
  };
}

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/**
 * The fake accounts. The three demo logins come first. After them: more job seekers, and employers
 * waiting for the admin, so the approval screens have something to show. These are made up.
 */
const SEED: StoredUser[] = [
  seed(uid(1), "seeker@lily.test", "Wanjiru Kamau", "254712345678", "seeker", null, "2026-09-02T08:00:00.000Z"),
  seed(uid(2), "employer@lily.test", "Otieno Traders", "254723456789", "employer", "approved", "2026-10-20T08:00:00.000Z"),
  seed(uid(3), "admin@lily.test", "Apptitude Admin", "254734567890", "admin", null),
  // The superadmin demo login, and two more admins for the Admins page (one of them disabled).
  seed(uid(4), "superadmin@lily.test", "Apptitude Superadmin", "254745678901", "superadmin", null),
  seed(uid(5), "njeri.admin@lily.test", "Njeri Wambui", "254733000005", "admin", null, "2026-10-02T09:00:00.000Z"),
  { ...seed(uid(6), "kevin.admin@lily.test", "Kevin Ochieng", "254733000006", "admin", null, "2026-10-15T09:00:00.000Z"), is_active: false },
  seed(uid(11), "brian@seekers.lily.test", "Brian Mutua", "254711000011", "seeker", null, "2026-10-11T10:30:00.000Z"),
  seed(uid(12), "faith@seekers.lily.test", "Faith Chebet", "254711000012", "seeker", null, "2026-10-29T14:10:00.000Z"),
  seed(uid(21), "peter@kamau-hardware.lily.test", "Peter Kamau", "254722000021", "employer", "pending", "2026-11-02T07:45:00.000Z"),
  seed(uid(22), "amina@savannah-logistics.lily.test", "Amina Hassan", "254722000022", "employer", "pending", "2026-11-04T12:20:00.000Z"),
  seed(uid(23), "bartholomew@coastal-hospitality.lily.test", "Bartholomew Wekesa-Odhiambo", "254722000023", "employer", "pending", "2026-11-06T16:05:00.000Z"),
  seed(uid(24), "grace@lily-noprofile.test", "Grace Njeri", "254722000024", "employer", "pending", "2026-11-07T09:15:00.000Z"),
  seed(uid(25), "hassan@dukawalla.lily.test", "Hassan Dukawalla", "254722000025", "employer", "rejected", "2026-10-25T11:00:00.000Z"),
];

/** Company details for the seeded employers. Anyone not listed here has an empty profile. */
const SEED_COMPANIES: Record<string, CompanyProfile> = {
  [uid(2)]: { company_name: "Otieno Traders", industry: "", size: "", location: "", website: "", description: "" },
  [uid(21)]: {
    company_name: "Kamau & Sons Hardware",
    industry: "Retail",
    size: "11-50",
    location: "Nakuru",
    website: "https://kamau-hardware.example.com",
    description: "Family hardware and building supplies shop with two branches. We hire shop assistants, drivers and a storekeeper.",
  },
  [uid(22)]: {
    company_name: "Savannah Logistics Ltd",
    industry: "Transport and logistics",
    size: "51-200",
    location: "Mombasa",
    website: "https://savannah-logistics.example.com",
    description: "Cross-border freight between Mombasa, Nairobi and Kampala.\nWe are growing our dispatch and customer care teams.",
  },
  [uid(23)]: {
    company_name: "Nyali Coastal Hospitality and Tourism Services Holdings Limited",
    industry: "Hospitality",
    size: "201-500",
    location: "Nyali, Mombasa County",
    website: "https://www.coastal-hospitality-holdings-group.example.com/careers/recruitment-and-talent-acquisition",
    description: "Four beach hotels and a safari lodge. ".repeat(12).trim(),
  },
  [uid(25)]: { company_name: "Dukawalla Imports", industry: "Wholesale", size: "1-10", location: "Eastleigh", website: "", description: "" },
};

type MockCandidate = Omit<Candidate, "unlocked"> & { email: string; phone: string };

const job = (company: string, title: string, start: string, end: string | null, description = "") => ({ company, title, start, end, description });
const school = (name: string, qualification: string, start: string, end: string) => ({ school: name, qualification, start, end });

/**
 * Made-up job seekers who can be found by search. Their email and phone are kept apart from what the
 * candidate routes return, and only the contact route reads them (after an unlock).
 */
const MOCK_CANDIDATES: MockCandidate[] = [
  {
    candidate_id: uid(101), headline: "Retail sales supervisor", summary: "Six years on shop floors in Nairobi, the last three leading a team of eight. Good with customers, stock counts and daily cash-ups.",
    location: "Nairobi", expected_salary: 45000, availability: "now", years_experience: 6, completeness: 88,
    skills: [{ name: "customer service", years: 6 }, { name: "inventory", years: 5 }, { name: "pos systems", years: 4 }, { name: "excel", years: 3 }],
    experience: [job("Naivas", "Shop floor supervisor", "2022-02-01", null, "Led eight people, weekly stock counts."), job("Quickmart", "Sales assistant", "2019-03-01", "2022-01-01")],
    education: [school("Kenya Institute of Business", "Certificate in Sales and Marketing", "2017-09-01", "2018-12-01")],
    has_cv: true, email: "grace.w@mail.lily.test", phone: "254711100101",
  },
  {
    candidate_id: uid(102), headline: "Delivery rider and logistics coordinator", summary: "Four years in last-mile delivery in Mombasa. Know the routes, keep the records straight.",
    location: "Mombasa", expected_salary: 40000, availability: "now", years_experience: 4, completeness: 72,
    skills: [{ name: "logistics", years: 4 }, { name: "driving", years: 4 }, { name: "route planning", years: 3 }, { name: "customer service", years: 2 }],
    experience: [job("Jumia Logistics", "Delivery rider", "2021-01-01", null), job("Pwani Couriers", "Rider", "2020-01-01", "2020-12-01")],
    education: [school("Mombasa Technical Institute", "Certificate in Logistics", "2018-01-01", "2019-12-01")],
    has_cv: false, email: "juma.k@mail.lily.test", phone: "254711100102",
  },
  {
    candidate_id: uid(103), headline: "Accountant (CPA part II)", summary: "Five years in small-business accounts: payables, payroll, VAT returns and month-end close.",
    location: "Nairobi", expected_salary: 120000, availability: "1_month", years_experience: 5, completeness: 92,
    skills: [{ name: "accounting", years: 5 }, { name: "excel", years: 5 }, { name: "quickbooks", years: 4 }, { name: "tax", years: 3 }],
    experience: [job("Kamau Associates", "Accountant", "2021-06-01", null, "Month-end close for 14 clients."), job("Sunrise Supplies", "Accounts clerk", "2019-01-01", "2021-05-01")],
    education: [school("University of Nairobi", "BCom, Accounting", "2014-09-01", "2018-06-01"), school("KASNEB", "CPA Part II", "2018-09-01", "2020-11-01")],
    has_cv: true, email: "mercy.a@mail.lily.test", phone: "254711100103",
  },
  {
    candidate_id: uid(104), headline: "Front-end developer", summary: "Three years building dashboards and storefronts with React and TypeScript.",
    location: "Nairobi", expected_salary: 150000, availability: "now", years_experience: 3, completeness: 85,
    skills: [{ name: "javascript", years: 3 }, { name: "react", years: 3 }, { name: "css", years: 4 }, { name: "typescript", years: 2 }],
    experience: [job("Pesa Labs", "Front-end developer", "2023-02-01", null), job("Freelance", "Web developer", "2021-01-01", "2023-01-01")],
    education: [school("Strathmore University", "BSc Informatics", "2017-09-01", "2021-06-01")],
    has_cv: true, email: "kevin.o@mail.lily.test", phone: "254711100104",
  },
  {
    candidate_id: uid(105), headline: "Python data analyst", summary: "Four years turning messy spreadsheets into reports people read. Python, SQL and Power BI.",
    location: "Nairobi", expected_salary: 130000, availability: "1_month", years_experience: 4, completeness: 80,
    skills: [{ name: "python", years: 4 }, { name: "sql", years: 4 }, { name: "excel", years: 4 }, { name: "power bi", years: 2 }],
    experience: [job("Safaricom", "Data analyst", "2022-04-01", null), job("KCB", "Reporting intern", "2021-01-01", "2022-03-01")],
    education: [school("JKUAT", "BSc Statistics", "2016-09-01", "2020-12-01")],
    has_cv: true, email: "lucy.n@mail.lily.test", phone: "254711100105",
  },
  {
    candidate_id: uid(106), headline: "Hotel receptionist", summary: "Two years at a Diani beach hotel. Fluent English and Swahili.",
    location: "Mombasa", expected_salary: 38000, availability: "now", years_experience: 2, completeness: 66,
    skills: [{ name: "front desk", years: 2 }, { name: "customer service", years: 2 }, { name: "english", years: 5 }, { name: "swahili", years: 5 }],
    experience: [job("Diani Sea Resort", "Receptionist", "2024-01-01", null)],
    education: [school("Utalii College", "Diploma in Front Office", "2021-09-01", "2023-12-01")],
    has_cv: false, email: "amina.s@mail.lily.test", phone: "254711100106",
  },
  {
    candidate_id: uid(107), headline: "Electrician (grade II)", summary: "Seven years of house wiring and, lately, solar installs for small shops.",
    location: "Nakuru", expected_salary: 55000, availability: "now", years_experience: 7, completeness: 70,
    skills: [{ name: "electrical wiring", years: 7 }, { name: "solar installation", years: 3 }, { name: "safety", years: 5 }],
    experience: [job("Rift Solar", "Installer", "2021-03-01", null), job("Self-employed", "Electrician", "2017-01-01", "2021-02-01")],
    education: [school("Nakuru Technical Training Institute", "Craft certificate in Electrical", "2015-01-01", "2016-11-01")],
    has_cv: false, email: "peter.m@mail.lily.test", phone: "254711100107",
  },
  {
    candidate_id: uid(108), headline: "Primary school teacher", summary: "Eight years teaching upper primary in Kisumu County.",
    location: "Kisumu", expected_salary: 50000, availability: "3_months", years_experience: 8, completeness: 78,
    skills: [{ name: "teaching", years: 8 }, { name: "classroom management", years: 8 }, { name: "english", years: 8 }],
    experience: [job("Lakeview Academy", "Class teacher", "2018-01-01", null)],
    education: [school("Kenyatta University", "Diploma in Primary Education", "2014-01-01", "2016-11-01")],
    has_cv: true, email: "dorcas.a@mail.lily.test", phone: "254711100108",
  },
  {
    candidate_id: uid(109), headline: "Customer support agent", summary: "First role was a one-year contract with a telecom call centre. Quick to learn.",
    location: "Nairobi", expected_salary: null, availability: "now", years_experience: 1, completeness: 61,
    skills: [{ name: "customer service", years: 1 }, { name: "ms office", years: 2 }, { name: "english", years: 4 }],
    experience: [job("Airtel", "Call centre agent", "2025-01-01", "2025-12-01")],
    education: [school("Multimedia University", "Diploma in IT", "2021-09-01", "2024-06-01")],
    has_cv: false, email: "brian.k@mail.lily.test", phone: "254711100109",
  },
  {
    candidate_id: uid(110), headline: "Warehouse storekeeper", summary: "Five years in a distribution warehouse. Forklift licensed.",
    location: "Nakuru", expected_salary: 42000, availability: "now", years_experience: 5, completeness: 74,
    skills: [{ name: "inventory", years: 5 }, { name: "forklift", years: 3 }, { name: "excel", years: 2 }],
    experience: [job("Bidco", "Storekeeper", "2021-01-01", null)],
    education: [], has_cv: true, email: "samuel.t@mail.lily.test", phone: "254711100110",
  },
  {
    candidate_id: uid(111), headline: "Full-stack developer", summary: "Six years shipping web products, from a payments dashboard to a school-fees app. Comfortable on both sides of the API.",
    location: "Nairobi", expected_salary: 180000, availability: "3_months", years_experience: 6, completeness: 90,
    skills: [{ name: "javascript", years: 6 }, { name: "react", years: 5 }, { name: "sql", years: 5 }, { name: "python", years: 4 }, { name: "aws", years: 2 }],
    experience: [job("Cellulant", "Software engineer", "2022-01-01", null), job("Andela", "Developer", "2019-06-01", "2021-12-01")],
    education: [school("University of Nairobi", "BSc Computer Science", "2015-09-01", "2019-06-01")],
    has_cv: true, email: "nancy.w@mail.lily.test", phone: "254711100111",
  },
  {
    candidate_id: uid(112), headline: "Graphic designer and brand illustrator for small businesses, events and community organisations across western Kenya", summary: "Three years designing logos, posters and social posts. ".repeat(6).trim(),
    location: "Kisumu", expected_salary: 60000, availability: "1_month", years_experience: 3, completeness: 68,
    skills: [{ name: "photoshop", years: 3 }, { name: "illustrator", years: 3 }, { name: "branding", years: 2 }],
    experience: [job("Studio Ziwa", "Designer", "2023-01-01", null)],
    education: [], has_cv: false, email: "otieno.d@mail.lily.test", phone: "254711100112",
  },
];

const MIN_SEARCHABLE = 60;
const STK_WINDOW_MS = 15 * 60 * 1000;
const NEW_PAYMENTS_PER_10_MIN = 3;
const SEARCHES_PER_MINUTE = 60;
const MOCK_FEE_KES = 500;

/**
 * What the fake provider does, by the last digit of the phone. 0: the customer cancels. 4: not enough
 * money. 5: slow, answers after 2.5 minutes (to see the app give up waiting and still unlock later). 8:
 * the provider cannot be reached (502). 9: money arrives but the amount is wrong, so it goes to review.
 * Anything else: succeeds after 3 seconds.
 */
function planFor(phone: string): { delay: number | null; outcome: MockPayment["outcome"] } {
  switch (phone.slice(-1)) {
    case "0": return { delay: 3000, outcome: "user_cancelled" };
    case "4": return { delay: 3000, outcome: "insufficient_funds" };
    case "5": return { delay: 150_000, outcome: "succeeded" };
    case "9": return { delay: 3000, outcome: "needs_review" };
    default: return { delay: 3000, outcome: "succeeded" };
  }
}

const AVAILABILITY_RANK: Record<Availability, number> = { now: 0, "1_month": 1, "3_months": 2 };
const WEIGHTS = { skills: 40, experience: 25, location: 15, salary: 10, quality: 10 } as const;

function withDefaults(user: StoredUser): StoredUser {
  return {
    ...user,
    created_at: user.created_at ?? EPOCH,
    approval_reason: user.approval_reason ?? null,
    approval_decided_at: user.approval_decided_at ?? null,
    is_active: user.is_active ?? true,
    removed_at: user.removed_at ?? null,
  };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function fail(status: number, code: string, message: string, fields?: Record<string, string>): Response {
  const body: ErrorBody = { error: { code, message, ...(fields ? { fields } : {}) } };
  return json(status, body);
}

const EMPTY_COMPANY: CompanyProfile = {
  company_name: "",
  industry: "",
  size: "",
  location: "",
  website: "",
  description: "",
};

const WEBSITE_MESSAGE = "Enter a valid web address starting with http:// or https://.";

function validWebsite(value: string): boolean {
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    return new URL(value).hostname.length > 0;
  } catch {
    return false;
  }
}

/** Same rules as the contract: six strings, trimmed, with limits; unknown fields are refused. */
function checkCompany(body: Record<string, unknown>): Record<string, string> {
  const fields: Record<string, string> = {};
  const keys = Object.keys(EMPTY_COMPANY);
  for (const key of Object.keys(body)) {
    if (!keys.includes(key)) fields[key] = "This field is not allowed.";
  }
  for (const key of keys as (keyof CompanyProfile)[]) {
    const value = body[key];
    if (value === undefined) continue; // A missing field becomes empty.
    if (typeof value !== "string") {
      fields[key] = "This must be text.";
      continue;
    }
    const trimmed = value.trim();
    if (trimmed.length > COMPANY_LIMITS[key]) fields[key] = `Use ${COMPANY_LIMITS[key]} characters or fewer.`;
    else if (key === "website" && trimmed !== "" && !validWebsite(trimmed)) fields.website = WEBSITE_MESSAGE;
  }
  return fields;
}

const EMPTY_PROFILE: SeekerProfileInput = {
  headline: "",
  summary: "",
  location: "",
  expected_salary: null,
  availability: "now",
  skills: [],
  experience: [],
  education: [],
};

/**
 * Same points as the contract: headline 10, summary 15, location 10, expected pay 5, a skill 20,
 * a job 20, education 10, CV 10 (only while a confirmed CV exists).
 */
export function mockCompleteness(p: SeekerProfileInput, hasCv = false): number {
  let score = 0;
  if (p.headline.trim()) score += 10;
  if (p.summary.trim()) score += 15;
  if (p.location.trim()) score += 10;
  if (p.expected_salary != null) score += 5;
  if (p.skills.length > 0) score += 20;
  if (p.experience.length > 0) score += 20;
  if (p.education.length > 0) score += 10;
  if (hasCv) score += 10;
  return score;
}

const isIsoDate = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));

const tooLong = (max: number) => `Use ${max} characters or fewer.`;

function checkProfile(body: Record<string, unknown>): Record<string, string> {
  const fields: Record<string, string> = {};
  const L = FIELD_LIMITS;

  const knownKeys = ["headline", "summary", "location", "expected_salary", "availability", "skills", "experience", "education", "completeness", "cv"];
  for (const key of Object.keys(body)) {
    if (!knownKeys.includes(key)) fields[key] = "This field is not allowed.";
  }

  const text = (key: "headline" | "summary" | "location", max: number) => {
    const value = body[key];
    if (typeof value !== "string") fields[key] = "This is required.";
    else if (value.length > max) fields[key] = tooLong(max);
  };
  text("headline", L.headline);
  text("summary", L.summary);
  text("location", L.location);
  for (const key of ["headline", "summary"] as const) {
    const kind = typeof body[key] === "string" ? findContact(body[key] as string) : null;
    if (kind && !fields[key]) fields[key] = `This looks like it contains ${kind === "email address" ? "an" : "a"} ${kind}. Please remove it.`;
  }

  const salary = body.expected_salary;
  if (salary !== null && salary !== undefined) {
    if (!Number.isInteger(salary) || (salary as number) < 0 || (salary as number) > L.salaryMax) {
      fields.expected_salary = "Enter a whole number of shillings from 0 to 10,000,000.";
    }
  }
  if (!["now", "1_month", "3_months"].includes(String(body.availability))) {
    fields.availability = "Choose when you can start.";
  }

  const list = (key: "skills" | "experience" | "education") => {
    const value = body[key];
    if (!Array.isArray(value)) {
      fields[key] = "This must be a list.";
      return [];
    }
    if (value.length > PROFILE_LIMITS[key]) {
      fields[key] = `You can add up to ${PROFILE_LIMITS[key]} here.`;
    }
    return value as Record<string, unknown>[];
  };
  const required = (key: string, value: unknown, max: number, message: string) => {
    const trimmed = String(value ?? "").trim();
    if (!trimmed) fields[key] = message;
    else if (trimmed.length > max) fields[key] = tooLong(max);
  };
  const dates = (key: "experience" | "education", row: Record<string, unknown>, i: number, startRequired: boolean) => {
    const start = row?.start;
    const end = row?.end;
    if (start == null) {
      if (startRequired) fields[`${key}.${i}.start`] = "Enter a start date.";
    } else if (!isIsoDate(start)) fields[`${key}.${i}.start`] = "Enter a valid date.";
    if (end != null) {
      if (!isIsoDate(end)) fields[`${key}.${i}.end`] = "Enter a valid date.";
      else if (isIsoDate(start) && end < start) {
        fields[`${key}.${i}.end`] = "The end date must be after the start.";
      }
    }
  };

  const seen = new Set<string>();
  list("skills").forEach((row, i) => {
    required(`skills.${i}.name`, row?.name, L.skillName, "Enter a skill.");
    const name = String(row?.name ?? "").trim().toLowerCase();
    if (name && seen.has(name)) fields[`skills.${i}.name`] = "You already added this skill.";
    seen.add(name);
    const years = row?.years;
    const validYears =
      typeof years === "number" &&
      years >= 0 &&
      years <= L.yearsMax &&
      Math.abs(years * 10 - Math.round(years * 10)) < 1e-9;
    if (!validYears) fields[`skills.${i}.years`] = "Enter years from 0 to 60, with at most one decimal.";
  });
  list("experience").forEach((row, i) => {
    required(`experience.${i}.company`, row?.company, L.company, "Enter the company.");
    required(`experience.${i}.title`, row?.title, L.title, "Enter the job title.");
    if (String(row?.description ?? "").length > L.description) {
      fields[`experience.${i}.description`] = tooLong(L.description);
    } else {
      const kind = findContact(String(row?.description ?? ""));
      if (kind) fields[`experience.${i}.description`] = `This looks like it contains ${kind === "email address" ? "an" : "a"} ${kind}. Please remove it.`;
    }
    dates("experience", row, i, true);
  });
  list("education").forEach((row, i) => {
    required(`education.${i}.school`, row?.school, L.school, "Enter the school.");
    required(`education.${i}.qualification`, row?.qualification, L.qualification, "Enter the qualification.");
    dates("education", row, i, false);
  });
  return fields;
}

/** Skills by years (highest first) then name; jobs and education newest start first. */
function sortProfile(profile: SeekerProfile): SeekerProfile {
  const newestFirst = <T extends { start?: string | null }>(rows: T[]) =>
    [...rows].sort((x, y) => (y.start ?? "").localeCompare(x.start ?? ""));
  return {
    ...profile,
    skills: [...profile.skills].sort((x, y) => y.years - x.years || x.name.localeCompare(y.name)),
    experience: newestFirst(profile.experience),
    education: newestFirst(profile.education),
  };
}

const csrfFor = (userId: string) => `mock-csrf-${userId}`;
function publicUser(stored: StoredUser): User {
  return {
    id: stored.id,
    email: stored.email,
    full_name: stored.full_name,
    phone: stored.phone,
    role: stored.role,
    email_verified: stored.email_verified,
    approval_status: stored.approval_status,
  };
}

export const MOCK_TOKEN_PREFIX = "mock-";
const RESET_LIMIT_PER_HOUR = 3;
const RESEND_LIMIT_PER_HOUR = 3;
const HOUR_MS = 60 * 60 * 1000;
const BAD_TOKEN = "This link is invalid or has expired.";

const MOCK_UPLOAD_PREFIX = "mock-upload://cv/";
/** A tiny PDF in /public that the mock "download" opens. It is the only file the mock serves. */
export const MOCK_DOWNLOAD_URL = "/mock/sample-cv.pdf";
const CV_UPLOADS_PER_HOUR = 10;
const CV_TYPE_VALUES: string[] = Object.values(CV_TYPES);
const MOCK_PHOTO_PREFIX = "mock-upload://photo/";
/** The browser crops and re-encodes before sending, so the stored photo is always one of these. */
const PHOTO_UPLOAD_TYPES = ["image/jpeg", "image/png", "image/webp"];
/** What the mock keeps for a photo: the image itself, so it shows after a reload. Live it is an R2 object. */
type PendingPhoto = { userId: string; contentType: string; size: number; dataUrl: string | null };

async function toDataUrl(blob: Blob, contentType: string): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${contentType};base64,${btoa(text)}`;
}

type PendingUpload = {
  userId: string;
  filename: string;
  contentType: string;
  size: number;
  /** Set once the mock "storage" has received a matching PUT. */
  received: { size: number; contentType: string } | null;
};

/** Folders and control characters are dropped. Only a display name. */
function displayName(raw: unknown): string {
  const last = String(raw ?? "").replace(/\\/g, "/").split("/").pop() ?? "";
  return last.replace(/[\u0000-\u001f\u007f]/g, "").trim();
}

/** The mock backend must never run against the real one. */
function assertMockMode() {
  if (process.env.NEXT_PUBLIC_API_MODE === "live") {
    throw new Error("The mock backend cannot be used when NEXT_PUBLIC_API_MODE is live.");
  }
}

export function createMockFetch(
  store: MockStore,
  now: () => number = Date.now,
  /** How long the pretend AI "thinks", in ms. The real one takes several seconds; tests pass 0. */
  options: { aiDelay?: number; seedApplicants?: boolean; seedHistory?: boolean } = {},
): FetchLike {
  assertMockMode();
  // The browser demo's year of history (see mockHistory.ts): more employers, and ~1,300 payments.
  const history = options.seedHistory ? historyEmployers() : [];
  const historyUsers: StoredUser[] = history.map((e) => ({
    ...seed(e.id, e.email, e.full_name, e.phone, "employer", e.status, e.created_at),
    approval_reason: e.reason,
    approval_decided_at: e.decided_at,
  }));
  const historyCompanies: Record<string, CompanyProfile> = Object.fromEntries(history.map((e) => [e.id, e.company]));
  const seedUsers = [...SEED, ...historyUsers];
  let historyRows: AdminPayment[] | null = null;
  const paymentHistory = () =>
    (historyRows ??= options.seedHistory
      ? historyPayments(
          now(),
          history.filter((e) => e.status === "approved").map((e) => ({ id: e.id, name: e.company.company_name })),
        )
      : []);
  // Saved accounts first. Seeded accounts the browser has not saved yet are added, so a browser that
  // kept its old accounts still gets the admin demo data.
  const users = () => {
    const saved = store.loadUsers();
    if (!saved) return seedUsers;
    const known = new Set(saved.map((user) => user.id));
    return [...saved, ...seedUsers.filter((user) => !known.has(user.id))].map(withDefaults);
  };
  const resetAsks = new Map<string, number[]>();
  const resendAsks = new Map<string, number[]>();
  const cvAsks = new Map<string, number[]>();
  // The fake storage: only what the contract needs to check. File bytes are never kept.
  const pendingUploads = new Map<string, PendingUpload>();
  const pendingPhotos = new Map<string, PendingPhoto>();
  const photoAsks = new Map<string, number[]>();

  /** A disabled or removed account has no working session, like the real server. */
  const canSignIn = (user: StoredUser) => user.is_active !== false && !user.removed_at;

  function currentUser(): StoredUser | null {
    const id = store.getSession();
    const found = users().find((user) => user.id === id) ?? null;
    return found && canSignIn(found) ? found : null;
  }

  function signup(input: Record<string, unknown>): Response {
    const fields: Record<string, string> = {};
    const email = String(input.email ?? "").trim().toLowerCase();
    const fullName = String(input.full_name ?? "").trim();
    const phone = String(input.phone ?? "");
    const password = String(input.password ?? "");
    const role = input.role;

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fields.email = "Enter a valid email address.";
    if (!fullName) fields.full_name = "Enter your full name.";
    if (!/^254[17]\d{8}$/.test(phone)) fields.phone = "Enter a valid Kenyan phone number.";
    if (password.length < 10) fields.password = "Use at least 10 characters.";
    if (role !== "seeker" && role !== "employer") fields.role = "Choose seeker or employer.";
    if (Object.keys(fields).length > 0) {
      return fail(422, "validation_error", "Please fix the highlighted fields.", fields);
    }

    const all = users();
    if (all.some((user) => user.email === email)) {
      return fail(409, "conflict", "An account with this email already exists.", {
        email: "An account with this email already exists.",
      });
    }

    const created: StoredUser = {
      id: crypto.randomUUID(),
      email,
      full_name: fullName,
      phone,
      role: role as "seeker" | "employer",
      email_verified: false,
      approval_status: role === "employer" ? "pending" : null,
      password,
      created_at: new Date(now()).toISOString(),
      approval_reason: null,
      approval_decided_at: null,
    };
    store.saveUsers([...all, created]);
    store.setSession(created.id);
    return json(201, { user: publicUser(created), csrf_token: csrfFor(created.id) });
  }

  function login(input: Record<string, unknown>): Response {
    const email = String(input.email ?? "").trim().toLowerCase();
    const found = users().find((user) => user.email === email);
    if (!found || found.password !== input.password || !canSignIn(found)) {
      return fail(401, "unauthenticated", "Invalid email or password.");
    }
    store.setSession(found.id);
    return json(200, { user: publicUser(found), csrf_token: csrfFor(found.id) });
  }

  function verifyEmail(input: Record<string, unknown>): Response {
    const token = String(input.token ?? "");
    if (!token.startsWith(MOCK_TOKEN_PREFIX)) {
      return fail(422, "validation_error", BAD_TOKEN, { token: BAD_TOKEN });
    }
    const signedIn = currentUser();
    if (signedIn) {
      store.saveUsers(
        users().map((user) => (user.id === signedIn.id ? { ...user, email_verified: true } : user)),
      );
    }
    return json(200, { status: "verified" });
  }

  function resetRequest(input: Record<string, unknown>): Response {
    const email = String(input.email ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return fail(422, "validation_error", "Enter a valid email address.", {
        email: "Enter a valid email address.",
      });
    }
    const recent = (resetAsks.get(email) ?? []).filter((time) => now() - time < HOUR_MS);
    if (recent.length >= RESET_LIMIT_PER_HOUR) {
      return fail(429, "rate_limited", "Too many requests. Try again later.");
    }
    resetAsks.set(email, [...recent, now()]);
    // Same answer whether or not the account exists.
    return json(202, { status: "accepted" });
  }

  function resetPassword(input: Record<string, unknown>): Response {
    const token = String(input.token ?? "");
    const newPassword = String(input.new_password ?? "");
    if (!token.startsWith(MOCK_TOKEN_PREFIX)) {
      return fail(422, "validation_error", BAD_TOKEN, { token: BAD_TOKEN });
    }
    if (newPassword.length < 10) {
      return fail(422, "validation_error", "Use at least 10 characters.", {
        new_password: "Use at least 10 characters.",
      });
    }
    // "mock-someone@example.com" changes that account's password. Any other mock- token just succeeds.
    const email = token.slice(MOCK_TOKEN_PREFIX.length).toLowerCase();
    const all = users();
    if (all.some((user) => user.email === email)) {
      store.saveUsers(all.map((user) => (user.email === email ? { ...user, password: newPassword } : user)));
    }
    store.setSession(null); // A reset signs the person out everywhere.
    return json(200, { status: "password_changed" });
  }

  /** What R2 does with the PUT: refuse it unless the type and exact size match what was asked. */
  function storePut(url: string, headers: Headers, payload: BodyInit | null | undefined): Response {
    const pending = pendingUploads.get(url.slice(MOCK_UPLOAD_PREFIX.length));
    const size = payload instanceof Blob ? payload.size : -1;
    if (!pending || headers.get("Content-Type") !== pending.contentType || size !== pending.size) {
      return new Response(null, { status: 403 });
    }
    pending.received = { size, contentType: pending.contentType };
    return new Response(null, { status: 200 });
  }

  /** The photo PUT: same rules as R2 (type and exact size must match the ticket). */
  async function photoPut(url: string, headers: Headers, payload: BodyInit | null | undefined): Promise<Response> {
    const pending = pendingPhotos.get(url.slice(MOCK_PHOTO_PREFIX.length));
    if (!pending || !(payload instanceof Blob) || headers.get("Content-Type") !== pending.contentType || payload.size !== pending.size) {
      return new Response(null, { status: 403 });
    }
    pending.dataUrl = await toDataUrl(payload, pending.contentType);
    return new Response(null, { status: 200 });
  }

  function photoUploadUrl(user: StoredUser, body: Record<string, unknown>): Response {
    const fields: Record<string, string> = {};
    for (const key of Object.keys(body)) {
      if (!["content_type", "size"].includes(key)) fields[key] = "This field is not allowed.";
    }
    if (typeof body.content_type !== "string" || !PHOTO_UPLOAD_TYPES.includes(body.content_type)) {
      fields.content_type = "Use a JPG, PNG or WebP image.";
    }
    const size = body.size;
    if (typeof size !== "number" || !Number.isInteger(size)) fields.size = "Enter the size in bytes.";
    else if (size < 1) fields.size = "The image is empty.";
    else if (size > PHOTO_MAX_BYTES) fields.size = "The image must be 5 MB or smaller.";
    if (Object.keys(fields).length > 0) return fail(422, "validation_error", "Please fix the highlighted fields.", fields);

    const recent = (photoAsks.get(user.id) ?? []).filter((time) => now() - time < HOUR_MS);
    if (recent.length >= CV_UPLOADS_PER_HOUR) return fail(429, "rate_limited", "Too many attempts. Try again later.");
    photoAsks.set(user.id, [...recent, now()]);

    for (const [id, item] of pendingPhotos) if (item.userId === user.id) pendingPhotos.delete(id);
    const id = crypto.randomUUID();
    pendingPhotos.set(id, { userId: user.id, contentType: body.content_type as string, size: size as number, dataUrl: null });
    return json(200, { upload_url: `${MOCK_PHOTO_PREFIX}${id}`, method: "PUT", headers: { "Content-Type": body.content_type }, expires_in: 600 });
  }

  function photoConfirm(user: StoredUser): Response {
    const entry = [...pendingPhotos].find(([, item]) => item.userId === user.id);
    if (!entry || !entry[1].dataUrl) {
      return fail(422, "validation_error", "Please fix the highlighted fields.", {
        file: entry ? "We could not find your photo yet. Upload it and try again." : "There is no upload waiting. Choose your photo again.",
      });
    }
    pendingPhotos.delete(entry[0]);
    const profiles = store.loadProfiles();
    const current = profiles[user.id] ?? { ...EMPTY_PROFILE, completeness: 0, cv: null };
    // The photo does not count towards completeness (the eight scored items stay the same).
    const next: SeekerProfile = { ...current, cv: current.cv ?? null, photo: { url: entry[1].dataUrl, uploaded_at: new Date(now()).toISOString() } };
    store.saveProfiles({ ...profiles, [user.id]: next });
    return json(200, next);
  }

  function photoDelete(user: StoredUser): Response {
    for (const [id, item] of pendingPhotos) if (item.userId === user.id) pendingPhotos.delete(id);
    const profiles = store.loadProfiles();
    if (profiles[user.id]?.photo) store.saveProfiles({ ...profiles, [user.id]: { ...profiles[user.id], photo: null } });
    return new Response(null, { status: 204 });
  }

  function cvUploadUrl(user: StoredUser, body: Record<string, unknown>): Response {
    const fields: Record<string, string> = {};
    for (const key of Object.keys(body)) {
      if (!["filename", "content_type", "size"].includes(key)) {
        fields[key] = "This field is not allowed.";
      }
    }
    const filename = displayName(body.filename);
    if (!filename) fields.filename = "Give the file a name.";
    else if (filename.length > 200) {
      fields.filename = "The file name is too long (200 characters at most).";
    }
    if (typeof body.content_type !== "string" || !CV_TYPE_VALUES.includes(body.content_type)) {
      fields.content_type = "Only PDF and Word (.docx) files are allowed.";
    }
    const size = body.size;
    if (typeof size !== "number" || !Number.isInteger(size)) fields.size = "Enter the size in bytes.";
    else if (size < 1) fields.size = "The file is empty.";
    else if (size > CV_MAX_BYTES) fields.size = "The file must be 5 MB or smaller.";
    if (Object.keys(fields).length > 0) {
      return fail(422, "validation_error", "Please fix the highlighted fields.", fields);
    }

    const recent = (cvAsks.get(user.id) ?? []).filter((time) => now() - time < HOUR_MS);
    if (recent.length >= CV_UPLOADS_PER_HOUR) {
      return fail(429, "rate_limited", "Too many attempts. Try again later.");
    }
    cvAsks.set(user.id, [...recent, now()]);

    // A new link replaces any earlier unconfirmed upload.
    for (const [id, item] of pendingUploads) if (item.userId === user.id) pendingUploads.delete(id);
    const id = crypto.randomUUID();
    pendingUploads.set(id, {
      userId: user.id,
      filename,
      contentType: body.content_type as string,
      size: size as number,
      received: null,
    });
    return json(200, {
      upload_url: `${MOCK_UPLOAD_PREFIX}${id}`,
      method: "PUT",
      headers: { "Content-Type": body.content_type },
      expires_in: 600,
    });
  }

  function cvConfirm(user: StoredUser): Response {
    const entry = [...pendingUploads].find(([, item]) => item.userId === user.id);
    if (!entry) {
      return fail(422, "validation_error", "Please fix the highlighted fields.", {
        file: "There is no upload waiting. Choose your file again.",
      });
    }
    const [id, pending] = entry;
    if (!pending.received) {
      return fail(422, "validation_error", "Please fix the highlighted fields.", {
        file: "We could not find your file yet. Upload it and try again.",
      });
    }
    pendingUploads.delete(id);
    const profiles = store.loadProfiles();
    const current = profiles[user.id] ?? { ...EMPTY_PROFILE, completeness: 0, cv: null };
    const next: SeekerProfile = {
      ...current,
      cv: {
        filename: pending.filename,
        size: pending.received.size,
        uploaded_at: new Date(now()).toISOString(),
      },
    };
    next.completeness = mockCompleteness(next, true);
    store.saveProfiles({ ...profiles, [user.id]: next });
    return json(200, next);
  }

  function cvDelete(user: StoredUser): Response {
    for (const [id, item] of pendingUploads) if (item.userId === user.id) pendingUploads.delete(id);
    const profiles = store.loadProfiles();
    const current = profiles[user.id];
    if (current?.cv) {
      const next: SeekerProfile = { ...current, cv: null };
      next.completeness = mockCompleteness(next, false);
      store.saveProfiles({ ...profiles, [user.id]: next });
    }
    return new Response(null, { status: 204 });
  }

  const companyOf = (userId: string): CompanyProfile =>
    store.loadCompanies()[userId] ?? SEED_COMPANIES[userId] ?? historyCompanies[userId] ?? EMPTY_COMPANY;

  function approvalOf(user: StoredUser): Approval {
    return {
      user_id: user.id,
      full_name: user.full_name,
      email: user.email,
      phone: user.phone,
      status: (user.approval_status ?? "pending") as Decision,
      company: companyOf(user.id),
      created_at: user.created_at ?? EPOCH,
      decided_at: user.approval_decided_at ?? null,
      reason: user.approval_reason ?? null,
    };
  }

  /** limit 1 to 100 (default 20) and an opaque cursor (here: how many rows to skip). */
  function paged<T>(rows: T[], query: URLSearchParams, extra: Record<string, unknown> = {}): Response {
    const limit = query.has("limit") ? Number(query.get("limit")) : 20;
    const cursor = query.get("cursor");
    const skip = cursor === null ? 0 : Number(cursor);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      return fail(422, "validation_error", "Some fields are invalid.", { limit: "Use a number from 1 to 100." });
    }
    if (!Number.isInteger(skip) || skip < 0) {
      return fail(422, "validation_error", "Some fields are invalid.", { cursor: "This cursor is not valid." });
    }
    const items = rows.slice(skip, skip + limit);
    return json(200, { items, next_cursor: skip + limit < rows.length ? String(skip + limit) : null, ...extra });
  }

  /** Same order as the contract: waiting is oldest signup first, decided is newest decision first. */
  function listApprovals(query: URLSearchParams): Response {
    const status = query.get("status") ?? "pending";
    if (!["pending", "approved", "rejected"].includes(status)) {
      return fail(422, "validation_error", "Some fields are invalid.", { status: "Use pending, approved or rejected." });
    }
    const rows = users()
      .filter((user) => user.role === "employer" && user.approval_status === status)
      .map(approvalOf)
      .sort((a, b) =>
        status === "pending"
          ? a.created_at.localeCompare(b.created_at) || a.user_id.localeCompare(b.user_id)
          : (b.decided_at ?? "").localeCompare(a.decided_at ?? "") || b.user_id.localeCompare(a.user_id),
      );
    return paged(rows, query);
  }

  function decide(userId: string, to: "approved" | "rejected", body: Record<string, unknown>): Response {
    const target = users().find((user) => user.id === userId && user.role === "employer");
    if (!target) return fail(404, "not_found", "We couldn't find that employer.");

    const fields: Record<string, string> = {};
    for (const key of Object.keys(body)) if (key !== "reason") fields[key] = "This field is not allowed.";
    const raw = body.reason;
    if (raw !== undefined && typeof raw !== "string") fields.reason = "This must be text.";
    const reason = typeof raw === "string" ? raw.trim() : "";
    if (reason.length > REASON_MAX) fields.reason = `Use ${REASON_MAX} characters or fewer.`;
    else if (to === "rejected" && !reason) fields.reason = "Give a reason, up to 500 characters.";
    if (Object.keys(fields).length > 0) {
      return fail(422, "validation_error", "Some fields are invalid.", fields);
    }
    if (target.approval_status === to) {
      return fail(409, "conflict", `This employer is already ${to}.`);
    }

    const changed: StoredUser = {
      ...target,
      approval_status: to,
      approval_reason: reason || null,
      approval_decided_at: new Date(now()).toISOString(),
    };
    store.saveUsers(users().map((user) => (user.id === userId ? changed : user)));
    return json(200, approvalOf(changed));
  }

  /**
   * Every payment on the pretend server: the made-up ones, then the real ones employers started here, so an
   * unlock made in mock mode shows. A phone ending in 9 is held for review (amount mismatch).
   */
  function allAdminPayments(): AdminPayment[] {
    const people = users();
    const real: AdminPayment[] = Object.values(store.loadPayments())
      .map(settle)
      .map((p) => {
        const held = p.status === "needs_review";
        const done = p.status === "succeeded";
        return {
          id: p.id,
          employer_id: p.employer_id,
          employer_name: companyOf(p.employer_id).company_name || people.find((u) => u.id === p.employer_id)?.full_name || "",
          target_type: "unlock" as const,
          target_id: p.candidate_id,
          amount_kes: MOCK_FEE_KES,
          phone: maskPhone(p.phone),
          status: done ? "paid" : p.status,
          mpesa_receipt: done ? `MOCK${p.id.replace(/\W/g, "").slice(-6).toUpperCase()}` : null,
          failure_reason: p.status === "failed" ? p.failure_code : null,
          review_reason: held ? ("amount_mismatch" as const) : null,
          reported_amount_kes: held ? 50 : null,
          reported_receipt: held ? `MOCK${p.id.replace(/\W/g, "").slice(-6).toUpperCase()}` : null,
          created_at: new Date(p.created_at).toISOString(),
          expires_at: new Date(p.expires_at).toISOString(),
          paid_at: done && p.settle_at !== null ? new Date(p.settle_at).toISOString() : null,
          last_queried_at: held && p.settle_at !== null ? new Date(p.settle_at).toISOString() : null,
        };
      });
    return [...SEED_ADMIN_PAYMENTS, ...paymentHistory(), ...real].sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
  }

  type AuditSeed = { action: string; actor: string; target: string | null; targetType: string | null; at: string };
  /**
   * The pretend audit log: about 90 entries from July to early December, in the backend's own action names
   * (approvals, payment reviews, application status changes, admin changes), then whatever the superadmin does
   * in this session. Fixed dates, so it reads the same on every load.
   */
  function seedAudit(): AuditSeed[] {
    const people = users();
    const employers = people.filter((u) => u.role === "employer").map((u) => u.id);
    const payments = allAdminPayments().map((p) => p.id);
    const staff = [uid(3), uid(3), uid(5)]; // the admin does most of the work, Njeri some
    const rows: AuditSeed[] = [
      { action: "admin.create", actor: uid(4), target: uid(5), targetType: "user", at: "2026-10-02T09:00:00.000Z" },
      { action: "admin.create", actor: uid(4), target: uid(6), targetType: "user", at: "2026-10-15T09:00:00.000Z" },
      { action: "approval.approve", actor: uid(3), target: uid(2), targetType: "user", at: "2026-10-21T09:00:00.000Z" },
      { action: "approval.reject", actor: uid(3), target: uid(25), targetType: "user", at: "2026-10-25T12:00:00.000Z" },
      { action: "admin.disable", actor: uid(4), target: uid(6), targetType: "user", at: "2026-11-20T10:30:00.000Z" },
    ];
    const start = Date.parse("2026-07-01T05:00:00.000Z");
    for (let i = 0; i < 86; i++) {
      const at = new Date(start + Math.floor(i * 1.78 * 86_400_000) + ((i * 37) % 540) * 60_000).toISOString();
      const by = Date.parse(at) >= Date.parse("2026-10-02T09:00:00.000Z") ? staff[i % 3] : uid(3);
      const kind = i % 10;
      if (kind <= 3 && employers.length) rows.push({ action: "approval.approve", actor: by, target: employers[i % employers.length], targetType: "user", at });
      else if (kind === 4 && employers.length) rows.push({ action: "approval.reject", actor: by, target: employers[(i + 1) % employers.length], targetType: "user", at });
      else if (kind <= 6 && employers.length) rows.push({ action: "application.status", actor: employers[i % employers.length], target: uid(600 + i), targetType: "application", at });
      else if (kind === 7 && payments.length) rows.push({ action: "payment.confirm", actor: by, target: payments[i % payments.length], targetType: "payment", at });
      else if (kind === 8 && payments.length) rows.push({ action: "payment.reject", actor: by, target: payments[(i + 2) % payments.length], targetType: "payment", at });
      else rows.push({ action: i % 20 === 9 ? "admin.enable" : "admin.disable", actor: uid(4), target: uid(6), targetType: "user", at });
    }
    return rows.sort((a, b) => a.at.localeCompare(b.at));
  }
  let audit: AuditSeed[] | null = null;
  const auditRows = () => (audit ??= seedAudit());
  const record = (actor: string, action: string, target: string) =>
    auditRows().push({ action, actor, target, targetType: "user", at: new Date(now()).toISOString() });

  /** GET /superadmin/audit-log: newest first, with the backend's filters (actor_id, target_id, action). */
  function auditLog(query: URLSearchParams): Response {
    const byId = new Map(users().map((user) => [user.id, user]));
    const actor = query.get("actor_id");
    const target = query.get("target_id");
    const action = query.get("action");
    const rows = auditRows()
      .map((entry, index) => ({
        id: index + 1,
        action: entry.action,
        actor_id: entry.actor,
        actor_email: byId.get(entry.actor)?.email ?? null,
        target_type: entry.targetType,
        target_id: entry.target,
        // Seekers' emails are not on the users row in the real database, so they show as null.
        target_email: entry.targetType === "user" && entry.target && byId.get(entry.target)?.role !== "seeker" ? (byId.get(entry.target)?.email ?? null) : null,
        created_at: entry.at,
      }))
      .filter((row) => (!actor || row.actor_id === actor) && (!target || row.target_id === target) && (!action || row.action === action))
      .reverse();
    return paged(rows, query);
  }

  /**
   * New accounts per UTC day (mock only, see SignupDay). The mock has only a handful of accounts, so a fixed
   * demo series (the same every load) is added to them, otherwise the chart would have nothing to draw.
   */
  function signupsByDay(query: URLSearchParams): Response {
    const span = Number(query.get("days") ?? 30);
    if (![30, 90, 365].includes(span)) {
      return fail(422, "validation_error", "Some fields are invalid.", { days: "Use 30, 90 or 365." });
    }
    const DAY = 86_400_000;
    const today = Math.floor(now() / DAY) * DAY;
    const real = new Map<string, { seekers: number; employers: number }>();
    for (const user of users()) {
      if ((user.role !== "seeker" && user.role !== "employer") || !user.created_at) continue;
      const day = user.created_at.slice(0, 10);
      const row = real.get(day) ?? { seekers: 0, employers: 0 };
      if (user.role === "seeker") row.seekers += 1;
      else row.employers += 1;
      real.set(day, row);
    }
    const days = [];
    for (let i = span - 1; i >= 0; i--) {
      const at = today - i * DAY;
      const day = new Date(at).toISOString().slice(0, 10);
      const n = Math.floor(at / DAY);
      const weekday = new Date(at).getUTCDay();
      const quiet = weekday === 0 || weekday === 6 ? 0 : 1;
      const seekers = ((n * 7) % 5) * quiet + ((n * 3) % 2) + (real.get(day)?.seekers ?? 0);
      const employers = (n % 6 === 0 ? 1 : 0) * quiet + (real.get(day)?.employers ?? 0);
      days.push({ day, seekers, employers });
    }
    return json(200, { days });
  }

  /** GET /admin/stats, counted from the mock accounts and payments. */
  function adminStats(): Response {
    const all = users();
    const employers = (status: string) => all.filter((user) => user.role === "employer" && user.approval_status === status).length;
    const payments = allAdminPayments();
    return json(200, {
      employers_pending: employers("pending"),
      employers_approved: employers("approved"),
      employers_rejected: employers("rejected"),
      seekers: all.filter((user) => user.role === "seeker").length,
      unlocks: payments.filter((p) => p.status === "paid" && p.target_type === "unlock").length,
      payments_needing_review: payments.filter((p) => p.status === "needs_review").length,
    });
  }

  const adminOut = (user: StoredUser) => ({
    id: user.id,
    email: user.email,
    full_name: user.full_name,
    phone: user.phone,
    is_active: user.is_active !== false,
    created_at: user.created_at ?? EPOCH,
  });

  /** The superadmin's admin management, as the real /superadmin routes answer. Only role "admin" rows that are not removed. */
  function superadminRoutes(actorId: string, method: string, path: string, query: URLSearchParams, body: Record<string, unknown>): Response | null {
    if (method === "GET" && path === "/superadmin/audit-log") return auditLog(query);
    if (method === "GET" && path === "/superadmin/stats/signups") return signupsByDay(query);
    const live = (user: StoredUser) => user.role === "admin" && !user.removed_at;
    if (method === "GET" && path === "/superadmin/admins") {
      const items = users()
        .filter(live)
        .sort((a, b) => (a.created_at ?? EPOCH).localeCompare(b.created_at ?? EPOCH) || a.id.localeCompare(b.id))
        .map(adminOut);
      return json(200, { items });
    }
    if (method === "POST" && path === "/superadmin/admins") {
      const fields: Record<string, string> = {};
      // Unknown fields are refused, so nobody can slip in a role.
      for (const key of Object.keys(body)) {
        if (!["email", "full_name", "phone", "password"].includes(key)) fields[key] = "This field is not allowed.";
      }
      const email = String(body.email ?? "").trim().toLowerCase();
      const fullName = String(body.full_name ?? "").trim();
      const phone = String(body.phone ?? "");
      const password = String(body.password ?? "");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fields.email = "Enter a valid email address.";
      if (!fullName) fields.full_name = "Enter the admin's full name.";
      if (!/^254[17]\d{8}$/.test(phone)) fields.phone = "Enter a valid Kenyan phone number.";
      if (password.length < 12) fields.password = "Use at least 12 characters.";
      if (Object.keys(fields).length > 0) return fail(422, "validation_error", "Please fix the highlighted fields.", fields);
      const all = users();
      if (all.some((user) => user.email === email)) {
        return fail(409, "conflict", "An account with that email already exists.", { email: "An account with that email already exists." });
      }
      const created: StoredUser = {
        id: crypto.randomUUID(),
        email,
        full_name: fullName,
        phone,
        role: "admin",
        email_verified: true,
        approval_status: null,
        password,
        created_at: new Date(now()).toISOString(),
        approval_reason: null,
        approval_decided_at: null,
        is_active: true,
        removed_at: null,
      };
      store.saveUsers([...all, created]);
      record(actorId, "admin.create", created.id);
      return json(201, adminOut(created));
    }
    const one = path.match(/^\/superadmin\/admins\/([^/]+)(?:\/(disable|enable))?$/);
    if (!one) return null;
    const id = decodeURIComponent(one[1]);
    const action = one[2];
    if (!(action ? method === "POST" : method === "DELETE")) return null;
    const all = users();
    const target = all.find((user) => user.id === id && live(user));
    if (!target) return fail(404, "not_found", "Admin not found.");
    if (!action) {
      store.saveUsers(all.map((user) => (user.id === id ? { ...user, is_active: false, removed_at: new Date(now()).toISOString() } : user)));
      record(actorId, "admin.remove", id);
      return new Response(null, { status: 204 });
    }
    const active = action === "enable";
    if ((target.is_active !== false) === active) return fail(409, "conflict", `This admin is already ${active ? "enabled" : "disabled"}.`);
    const updated = { ...target, is_active: active };
    store.saveUsers(all.map((user) => (user.id === id ? updated : user)));
    record(actorId, active ? "admin.enable" : "admin.disable", id);
    return json(200, adminOut(updated));
  }

  /** GET /admin/payments: newest first, filtered by status, with the total held for review whatever the filter. */
  function adminPayments(query: URLSearchParams): Response {
    const status = query.get("status");
    if (status !== null && !(ADMIN_PAYMENT_FILTERS as readonly string[]).includes(status)) {
      return fail(422, "validation_error", "Some fields are invalid.", { status: "Use pending, paid, failed, expired or needs_review." });
    }
    const all = allAdminPayments();
    return paged(all.filter((payment) => !status || payment.status === status), query, { needs_review_count: all.filter((p) => p.status === "needs_review").length });
  }

  function admin(method: string, path: string, query: URLSearchParams, body: Record<string, unknown>): Response | null {
    if (method === "GET" && path === "/admin/approvals") return listApprovals(query);
    const decision = path.match(/^\/admin\/approvals\/([^/]+)\/(approve|reject)$/);
    if (method === "POST" && decision) {
      return decide(decodeURIComponent(decision[1]), decision[2] === "approve" ? "approved" : "rejected", body);
    }
    if (method === "GET" && path === "/admin/payments") return adminPayments(query);
    // ASSUMED shape, not in the contract: users with their signup date, newest first.
    if (method === "GET" && path === "/admin/users") {
      const role = query.get("role");
      const rows = users()
        .filter((user) => user.role !== "admin" && (!role || user.role === role))
        .map((user) => ({ id: user.id, full_name: user.full_name, role: user.role, created_at: user.created_at ?? EPOCH }))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      return paged(rows, query);
    }
    return null;
  }

  /** Candidates a search can find: the made-up ones, plus any saved seeker profile that is complete enough. */
  function searchableCandidates(): MockCandidate[] {
    const profiles = store.loadProfiles();
    const real: MockCandidate[] = [];
    for (const user of users()) {
      const profile = profiles[user.id];
      if (user.role !== "seeker" || !profile || profile.completeness < MIN_SEARCHABLE) continue;
      real.push(candidateFromProfile(user, profile));
    }
    return [...MOCK_CANDIDATES, ...real];
  }

  /** A saved seeker profile as a candidate. */
  function candidateFromProfile(user: StoredUser, profile: ReturnType<MockStore["loadProfiles"]>[string]): MockCandidate {
    const months = profile.experience.reduce((sum, row) => {
      const from = Date.parse(row.start);
      const to = row.end ? Date.parse(row.end) : now();
      return Number.isNaN(from) || Number.isNaN(to) ? sum : sum + Math.max(0, (to - from) / (30.44 * 86_400_000));
    }, 0);
    return {
      candidate_id: user.id,
      headline: profile.headline,
      summary: profile.summary,
      location: profile.location,
      expected_salary: profile.expected_salary,
      availability: profile.availability,
      years_experience: Math.round((months / 12) * 10) / 10,
      completeness: profile.completeness,
      skills: profile.skills,
      experience: profile.experience,
      education: profile.education.map((row) => ({ ...row, start: row.start ?? null, end: row.end ?? null })),
      has_cv: profile.cv !== null,
      email: user.email,
      phone: user.phone,
    };
  }

  /** GET /employers/me/jobs/{id}/applications: who applied, newest first. Read only; there is no contact field. */
  function applicantsOf(job: Job, query: URLSearchParams): Response {
    const limit = Number(query.get("limit") ?? 20);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) return fail(422, "validation_error", "Some fields are invalid.", { limit: "Use a number from 1 to 100." });
    const people = users();
    const profiles = store.loadProfiles();
    const rows = store
      .loadApplications()
      .filter((row) => row.job_id === job.id)
      .sort(newestFirst)
      .map((row) => {
        const made = MOCK_CANDIDATES.find((c) => c.candidate_id === row.seeker_id);
        const owner = people.find((person) => person.id === row.seeker_id);
        const profile = profiles[row.seeker_id];
        const c = made ?? (owner && profile ? candidateFromProfile(owner, profile) : null);
        // Built field by field: the email and phone never go into this answer.
        const candidate = c
          ? { seeker_id: c.candidate_id, headline: c.headline, location: c.location, years_experience: c.years_experience, skills: c.skills, completeness: c.completeness }
          : { seeker_id: row.seeker_id, headline: "", location: "", years_experience: 0, skills: [], completeness: 0 };
        return { id: row.id, status: row.status, created_at: row.created_at, candidate };
      });
    const skip = Number(query.get("cursor") ?? 0) || 0;
    return json(200, { items: rows.slice(skip, skip + limit), next_cursor: skip + limit < rows.length ? String(skip + limit) : null });
  }

  /** Mock mode only: a newly published job gets two made-up applicants, so the employer's first look is not empty. */
  function seedApplicants(job: Job): MockApplication[] {
    // From the title, not the id: the id is made from the clock, so the same job would get different people each run.
    const at = [...job.title].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
    return [0, 1].map((n) => ({
      id: `00000000-0000-4000-9a00-${String(now() % 1_000_000_000).padStart(9, "0")}${String(applicationSerial.n++ % 1000).padStart(3, "0")}`,
      seeker_id: MOCK_CANDIDATES[(at + n * 3) % MOCK_CANDIDATES.length].candidate_id,
      job_id: job.id,
      // The older one has been looked at. Nothing in the API lets an employer do this; it only shows the word.
      status: n === 0 ? "reviewed" : "submitted",
      created_at: new Date(now() - (2 - n) * 60_000).toISOString(),
    }));
  }

  /** The gate every employer-only route has: approved employers pass, pending and rejected get not_approved. */
  function employerOnly(user: StoredUser): Response | null {
    if (user.role !== "employer") return fail(403, "forbidden", "Only employers can use this.");
    if (user.approval_status !== "approved") return fail(403, "not_approved", "Your account has not been approved yet.");
    return null;
  }

  function tooMany(message: string, seconds: number): Response {
    return new Response(JSON.stringify({ error: { code: "rate_limited", message } } satisfies ErrorBody), {
      status: 429,
      headers: { "Content-Type": "application/json", "Retry-After": String(seconds) },
    });
  }


  // ----- Staff chat: the superadmin and the admins (docs/api-contract.md, "Staff chat") -----

  const CHAT_LIMIT = 30;
  const CHAT_WINDOW_MS = 10 * 60 * 1000;
  const CHAT_PREVIEW = 120;

  /** The all_admins thread always exists; the browser demo also starts with a short conversation, once. */
  function chatState(): MockChat {
    let state = store.loadChat();
    if (!state.threads.some((t) => t.kind === "all_admins")) {
      state = { ...state, threads: [{ id: uid(950), kind: "all_admins", admin_id: null }, ...state.threads] };
      store.saveChat(state);
    }
    if (options.seedHistory && !state.seeded) {
      const direct = { id: uid(951), kind: "direct" as const, admin_id: uid(3) };
      const at = (iso: string) => iso;
      state = {
        ...state,
        seeded: true,
        threads: [...state.threads, direct],
        messages: [
          ...state.messages,
          { id: uid(960), thread_id: uid(950), sender_id: uid(4), body: "Hello everyone. From today, please clear the approvals queue before noon.", created_at: at("2026-12-01T06:30:00.000Z") },
          { id: uid(961), thread_id: uid(951), sender_id: uid(4), body: "Could you look at the held payments from last week?", created_at: at("2026-12-02T07:10:00.000Z") },
          { id: uid(962), thread_id: uid(951), sender_id: uid(3), body: "Yes, I will go through them this morning.", created_at: at("2026-12-02T07:25:00.000Z") },
          { id: uid(963), thread_id: uid(951), sender_id: uid(4), body: "Thank you.", created_at: at("2026-12-02T07:26:00.000Z") },
        ],
      };
      store.saveChat(state);
    }
    return state;
  }

  const activeAdmin = (id: string | null) => users().find((u) => u.id === id && u.role === "admin" && (u.is_active ?? true) && !u.removed_at);

  /** The thread if this person may read it, else null (the caller answers 404). */
  function visibleThread(user: StoredUser, state: MockChat, id: string): MockChatThread | null {
    const thread = state.threads.find((t) => t.id === id);
    if (!thread) return null;
    if (thread.kind === "all_admins") return thread;
    if (user.role === "admin" && thread.admin_id !== user.id) return null;
    return activeAdmin(thread.admin_id) ? thread : null;
  }

  function chatUnread(user: StoredUser, state: MockChat, threadId: string): number {
    const since = state.reads[threadId]?.[user.id];
    return state.messages.filter((m) => m.thread_id === threadId && m.sender_id !== user.id && (!since || m.created_at > since)).length;
  }

  function chatMessageOut(m: MockChatMessage) {
    const sender = users().find((u) => u.id === m.sender_id);
    return { id: m.id, thread_id: m.thread_id, sender_id: m.sender_id, sender_name: sender?.full_name ?? "Former admin", body: m.body, created_at: m.created_at };
  }

  /** Every thread this person sees, newest activity first; quiet ones last (all_admins first, then by name). */
  function chatThreads(user: StoredUser, state: MockChat) {
    const out: { id: string | null; kind: "direct" | "all_admins"; admin_id: string | null; admin_name: string | null; last_message_preview: string | null; last_message_at: string | null; unread_count: number }[] = [];
    const everyone = state.threads.find((t) => t.kind === "all_admins")!;
    out.push({ id: everyone.id, kind: "all_admins", admin_id: null, admin_name: null, last_message_preview: null, last_message_at: null, unread_count: 0 });
    const admins = users().filter((u) => u.role === "admin" && (u.is_active ?? true) && !u.removed_at && (user.role === "superadmin" || u.id === user.id));
    for (const admin of admins) {
      const thread = state.threads.find((t) => t.kind === "direct" && t.admin_id === admin.id);
      if (!thread && user.role === "admin") continue;
      out.push({ id: thread?.id ?? null, kind: "direct", admin_id: admin.id, admin_name: admin.full_name, last_message_preview: null, last_message_at: null, unread_count: 0 });
    }
    for (const t of out) {
      if (!t.id) continue;
      const mine = state.messages.filter((m) => m.thread_id === t.id);
      const last = mine[mine.length - 1];
      if (last) {
        t.last_message_preview = last.body.length <= CHAT_PREVIEW ? last.body : `${last.body.slice(0, CHAT_PREVIEW - 1).trimEnd()}…`;
        t.last_message_at = last.created_at;
      }
      t.unread_count = chatUnread(user, state, t.id);
    }
    const started = out.filter((t) => t.last_message_at).sort((a, b) => b.last_message_at!.localeCompare(a.last_message_at!));
    const quiet = out
      .filter((t) => !t.last_message_at)
      .sort((a, b) => Number(a.kind !== "all_admins") - Number(b.kind !== "all_admins") || (a.admin_name ?? "").toLowerCase().localeCompare((b.admin_name ?? "").toLowerCase()));
    return [...started, ...quiet];
  }

  function chatPost(user: StoredUser, state: MockChat, thread: MockChatThread, body: Record<string, unknown>): Response {
    const fields: Record<string, string> = {};
    for (const key of Object.keys(body)) if (key !== "body") fields[key] = "Extra inputs are not permitted";
    const text = typeof body.body === "string" ? body.body.trim() : "";
    if (!text) fields.body = "Write a message.";
    else if (text.length > CHAT_MESSAGE_MAX) fields.body = `Keep the message to ${CHAT_MESSAGE_MAX} characters.`;
    if (Object.keys(fields).length) return fail(422, "validation_error", "Some fields are invalid.", fields);
    const recent = state.messages.filter((m) => m.sender_id === user.id && now() - Date.parse(m.created_at) < CHAT_WINDOW_MS);
    if (recent.length >= CHAT_LIMIT) {
      const wait = Math.max(1, Math.ceil((Date.parse(recent[0].created_at) + CHAT_WINDOW_MS - now()) / 1000));
      return tooMany("You are sending messages too quickly. Try again in a few minutes.", wait);
    }
    const message: MockChatMessage = { id: crypto.randomUUID(), thread_id: thread.id, sender_id: user.id, body: text, created_at: new Date(now()).toISOString() };
    const threads = state.threads.some((t) => t.id === thread.id) ? state.threads : [...state.threads, thread];
    store.saveChat({ ...state, threads, messages: [...state.messages, message] });
    auditRows().push({ action: "chat.send", actor: user.id, target: thread.id, targetType: "chat_thread", at: message.created_at });
    return json(201, chatMessageOut(message));
  }

  function staffChatRoutes(user: StoredUser, method: string, path: string, query: URLSearchParams, body: Record<string, unknown>): Response | null {
    if (path !== "/staff-chat" && !path.startsWith("/staff-chat/")) return null;
    if (user.role !== "admin" && user.role !== "superadmin") return fail(403, "forbidden", "Only admins can use this.");
    const state = chatState();
    const missing = () => fail(404, "not_found", "Conversation not found.");

    if (path === "/staff-chat/threads" && method === "GET") return json(200, { items: chatThreads(user, state) });
    if (path === "/staff-chat/unread-count" && method === "GET") {
      return json(200, { unread_count: chatThreads(user, state).reduce((sum, t) => sum + t.unread_count, 0) });
    }

    const direct = path.match(/^\/staff-chat\/direct\/([^/]+)\/messages$/);
    if (direct && method === "POST") {
      if (user.role !== "superadmin") return fail(403, "forbidden", "Only the superadmin can start a conversation.");
      const adminId = decodeURIComponent(direct[1]);
      if (!activeAdmin(adminId)) return fail(404, "not_found", "Admin not found.");
      const thread = state.threads.find((t) => t.kind === "direct" && t.admin_id === adminId) ?? { id: crypto.randomUUID(), kind: "direct" as const, admin_id: adminId };
      return chatPost(user, state, thread, body);
    }

    const one = path.match(/^\/staff-chat\/threads\/([^/]+)\/(messages|read)$/);
    if (!one) return fail(404, "not_found", "We couldn't find that.");
    const thread = visibleThread(user, state, decodeURIComponent(one[1]));
    if (!thread) return missing();

    if (one[2] === "read" && method === "POST") {
      const at = new Date(now()).toISOString();
      const before = state.reads[thread.id]?.[user.id];
      store.saveChat({ ...state, reads: { ...state.reads, [thread.id]: { ...state.reads[thread.id], [user.id]: before && before > at ? before : at } } });
      return new Response(null, { status: 204 });
    }
    if (one[2] === "messages" && method === "POST") {
      if (thread.kind === "all_admins" && user.role !== "superadmin") return fail(403, "forbidden", "Only the superadmin writes to all admins.");
      return chatPost(user, state, thread, body);
    }
    if (one[2] === "messages" && method === "GET") {
      const newest = state.messages.filter((m) => m.thread_id === thread.id).reverse();
      const page = noticePage(newest, query);
      return page instanceof Response ? page : json(200, { items: page.items.map(chatMessageOut), next_cursor: page.next_cursor });
    }
    return fail(404, "not_found", "We couldn't find that.");
  }

  // ----- Announcements: staff write them, job seekers read them (docs/api-contract.md) -----

  const ANNOUNCEMENTS_PER_DAY = 10;
  const DAY_MS = 24 * HOUR_MS;

  /** The browser demo starts with a few notices, once; tests start empty. */
  function announcementsState(): MockAnnouncements {
    const state = store.loadAnnouncements();
    if (!options.seedHistory || state.seeded) return state;
    const seeded: MockAnnouncements = {
      ...state,
      seeded: true,
      items: [
        ...state.items,
        { id: uid(901), author_id: uid(3), title: "Welcome to Apptitude", body: "Thank you for joining. Finish your profile and upload your CV so employers can find you. A complete profile is shown higher in searches.", created_at: "2026-11-18T07:30:00.000Z", removed_at: null },
        { id: uid(902), author_id: uid(4), title: "Short courses start in January", body: "Free short courses in customer care, basic computer skills and bookkeeping start on 12 January. Places are limited, so watch this space for how to sign up.", created_at: "2026-11-27T09:00:00.000Z", removed_at: null },
        { id: uid(903), author_id: uid(3), title: "Site maintenance on Sunday", body: "Apptitude will be offline on Sunday from 2 am to 4 am for maintenance. Your profile and applications are safe.", created_at: "2026-12-02T15:45:00.000Z", removed_at: null },
      ],
    };
    store.saveAnnouncements(seeded);
    return seeded;
  }

  const noticeOrder = (a: MockAnnouncement, b: MockAnnouncement) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id);

  /** One page after `cursor` (the id of the last item shown), or a 422 for a cursor we never gave out. */
  function noticePage<T extends { id: string }>(rows: T[], query: URLSearchParams): { items: T[]; next_cursor: string | null } | Response {
    const limit = Number(query.get("limit") ?? "20");
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) return fail(422, "validation_error", "Some fields are invalid.", { limit: "Use a number from 1 to 100." });
    const cursor = query.get("cursor");
    let start = 0;
    if (cursor) {
      const at = rows.findIndex((row) => row.id === cursor);
      if (at < 0) return fail(422, "validation_error", "Some fields are invalid.", { cursor: "Invalid cursor." });
      start = at + 1;
    }
    const items = rows.slice(start, start + limit);
    return { items, next_cursor: start + limit < rows.length ? items[items.length - 1].id : null };
  }

  function announcementInput(body: Record<string, unknown>): { title: string; body: string } | Response {
    const fields: Record<string, string> = {};
    for (const key of Object.keys(body)) if (key !== "title" && key !== "body") fields[key] = "Extra inputs are not permitted";
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const text = typeof body.body === "string" ? body.body.trim() : "";
    if (!title) fields.title = "Write a title.";
    else if (title.length > ANNOUNCEMENT_LIMITS.title) fields.title = `Keep the title to ${ANNOUNCEMENT_LIMITS.title} characters.`;
    if (!text) fields.body = "Write a message.";
    else if (text.length > ANNOUNCEMENT_LIMITS.body) fields.body = `Keep the message to ${ANNOUNCEMENT_LIMITS.body} characters.`;
    if (Object.keys(fields).length) return fail(422, "validation_error", "Some fields are invalid.", fields);
    return { title, body: text };
  }

  function announcementRoutes(user: StoredUser, method: string, path: string, query: URLSearchParams, body: Record<string, unknown>): Response | null {
    const staffPath = path === "/admin/announcements" || path.startsWith("/admin/announcements/");
    const seekerPath = path === "/seekers/me/announcements" || path.startsWith("/seekers/me/announcements/");
    if (!staffPath && !seekerPath) return null;

    if (staffPath) {
      if (user.role !== "admin" && user.role !== "superadmin") return fail(403, "forbidden", "Only admins can use this.");
      const state = announcementsState();
      const readCount = (id: string) => Object.values(state.reads).filter((ids) => ids.includes(id)).length;
      const names = new Map(users().map((u) => [u.id, u.full_name]));
      const out = (a: MockAnnouncement) => ({ id: a.id, title: a.title, body: a.body, author_id: a.author_id, author_name: names.get(a.author_id) ?? "Apptitude team", created_at: a.created_at, read_count: readCount(a.id) });

      if (path === "/admin/announcements" && method === "GET") {
        const page = noticePage(state.items.filter((a) => !a.removed_at).sort(noticeOrder), query);
        return page instanceof Response ? page : json(200, { items: page.items.map(out), next_cursor: page.next_cursor });
      }
      if (path === "/admin/announcements" && method === "POST") {
        const input = announcementInput(body);
        if (input instanceof Response) return input;
        const mine = state.items.filter((a) => a.author_id === user.id && now() - Date.parse(a.created_at) < DAY_MS).sort((a, b) => a.created_at.localeCompare(b.created_at));
        if (mine.length >= ANNOUNCEMENTS_PER_DAY) {
          const wait = Math.max(1, Math.ceil((Date.parse(mine[0].created_at) + DAY_MS - now()) / 1000));
          return tooMany(`You can post ${ANNOUNCEMENTS_PER_DAY} announcements a day. Try again later.`, wait);
        }
        const made: MockAnnouncement = { id: crypto.randomUUID(), author_id: user.id, title: input.title, body: input.body, created_at: new Date(now()).toISOString(), removed_at: null };
        store.saveAnnouncements({ ...state, items: [...state.items, made] });
        auditRows().push({ action: "announcement.create", actor: user.id, target: made.id, targetType: "announcement", at: made.created_at });
        return json(201, out(made));
      }
      const one = path.match(/^\/admin\/announcements\/([^/]+)$/);
      if (one && method === "DELETE") {
        const id = decodeURIComponent(one[1]);
        const found = state.items.find((a) => a.id === id && !a.removed_at);
        if (!found) return fail(404, "not_found", "Announcement not found.");
        const at = new Date(now()).toISOString();
        store.saveAnnouncements({ ...state, items: state.items.map((a) => (a.id === id ? { ...a, removed_at: at } : a)) });
        auditRows().push({ action: "announcement.remove", actor: user.id, target: id, targetType: "announcement", at });
        return new Response(null, { status: 204 });
      }
      return fail(404, "not_found", "We couldn't find that.");
    }

    if (user.role !== "seeker") return fail(403, "forbidden", "Only job seekers can use this.");
    const state = announcementsState();
    const live = state.items.filter((a) => !a.removed_at).sort(noticeOrder);
    const read = new Set(state.reads[user.id] ?? []);
    if (path === "/seekers/me/announcements" && method === "GET") {
      const page = noticePage(live, query);
      if (page instanceof Response) return page;
      return json(200, {
        items: page.items.map((a) => ({ id: a.id, title: a.title, body: a.body, created_at: a.created_at, read: read.has(a.id) })),
        next_cursor: page.next_cursor,
        unread_count: live.filter((a) => !read.has(a.id)).length,
      });
    }
    if (path === "/seekers/me/announcements/read-all" && method === "POST") {
      store.saveAnnouncements({ ...state, reads: { ...state.reads, [user.id]: [...new Set([...read, ...live.map((a) => a.id)])] } });
      return new Response(null, { status: 204 });
    }
    const one = path.match(/^\/seekers\/me\/announcements\/([^/]+)\/read$/);
    if (one && method === "POST") {
      const id = decodeURIComponent(one[1]);
      if (!live.some((a) => a.id === id)) return fail(404, "not_found", "Announcement not found.");
      if (!read.has(id)) store.saveAnnouncements({ ...state, reads: { ...state.reads, [user.id]: [...read, id] } });
      return new Response(null, { status: 204 });
    }
    return fail(404, "not_found", "We couldn't find that.");
  }


  /** The provider answers when its time comes, whoever is looking: so a late success still unlocks. */
  function settle(payment: MockPayment): MockPayment {
    if (payment.status !== "pending") return payment;
    const time = now();
    let next = payment;
    if (payment.settle_at !== null && time >= payment.settle_at) {
      const outcome = payment.outcome;
      if (outcome === "succeeded") next = { ...payment, status: "succeeded" };
      else if (outcome === "needs_review") next = { ...payment, status: "needs_review" };
      else if (outcome) next = { ...payment, status: "failed", failure_code: outcome };
    } else if (time >= payment.expires_at) next = { ...payment, status: "expired" };
    if (next !== payment) {
      store.savePayments({ ...store.loadPayments(), [next.id]: next });
      if (next.status === "succeeded") {
        const unlocks = store.loadUnlocks();
        const have = unlocks[next.employer_id] ?? [];
        if (!have.includes(next.candidate_id)) store.saveUnlocks({ ...unlocks, [next.employer_id]: [...have, next.candidate_id] });
      }
    }
    return next;
  }

  function myPayments(employerId: string): MockPayment[] {
    return Object.values(store.loadPayments())
      .filter((payment) => payment.employer_id === employerId)
      .map(settle);
  }

  /** Who is unlocked, after letting any payment whose time has come settle first. */
  function unlockedBy(employerId: string): string[] {
    myPayments(employerId);
    return store.loadUnlocks()[employerId] ?? [];
  }

  function statusBody(payment: MockPayment) {
    return {
      payment_id: payment.id,
      status: payment.status,
      failure_code: payment.status === "failed" ? payment.failure_code : null,
      unlocked: unlockedBy(payment.employer_id).includes(payment.candidate_id),
      expires_at: new Date(payment.expires_at).toISOString(),
    };
  }

  const searchAsks = new Map<string, number[]>();

  function search(user: StoredUser, query: URLSearchParams): Response {
    const recent = (searchAsks.get(user.id) ?? []).filter((time) => now() - time < 60_000);
    if (recent.length >= SEARCHES_PER_MINUTE) return tooMany("Too many searches. Try again in a minute.", 60);
    searchAsks.set(user.id, [...recent, now()]);

    const fields: Record<string, string> = {};
    const known = ["skills", "location", "availability", "min_experience_years", "max_salary", "limit", "cursor", "job_id"];
    for (const key of query.keys()) if (!known.includes(key)) fields[key] = "This field is not allowed.";

    const jobId = query.get("job_id");
    // A job of this employer supplies defaults (its skills with years, minimum years, place, pay ceiling);
    // anything asked for explicitly wins. Another employer's job and an unknown one look the same.
    let job: Job | undefined;
    if (jobId !== null) {
      job = (store.loadJobs()[user.id] ?? []).find((row) => row.id === jobId);
      if (!job) return fail(404, "not_found", "We couldn't find that job.");
    }
    const asked = [...new Set(query.getAll("skills").map((value) => value.trim().toLowerCase()).filter(Boolean))];
    const skills = query.has("skills") ? asked : (job?.skills.map((skill) => skill.name) ?? []);
    const required = new Map(query.has("skills") ? [] : (job?.skills ?? []).map((skill) => [skill.name, skill.min_years] as const));
    if (asked.length > SEARCH_LIMITS.skills) fields.skills = `Ask for up to ${SEARCH_LIMITS.skills} skills.`;
    const location = (query.has("location") ? (query.get("location") ?? "") : (job?.location ?? "")).trim();
    if (location.length > SEARCH_LIMITS.location) fields.location = `Use ${SEARCH_LIMITS.location} characters or fewer.`;
    const availability = query.get("availability");
    if (availability !== null && !(availability in AVAILABILITY_RANK)) fields.availability = "Choose now, 1_month or 3_months.";
    const number = (key: string, min: number, max: number, whole: boolean): number | undefined => {
      const raw = query.get(key);
      if (raw === null || raw === "") return undefined;
      const value = Number(raw);
      if (!Number.isFinite(value) || value < min || value > max || (whole && !Number.isInteger(value))) {
        fields[key] = "This number is not valid.";
        return undefined;
      }
      return value;
    };
    const minYears = number("min_experience_years", 0, SEARCH_LIMITS.years, false) ?? (job && job.min_experience_years > 0 ? job.min_experience_years : undefined);
    const maxSalary = number("max_salary", 0, Number.MAX_SAFE_INTEGER, true) ?? job?.salary_max ?? undefined;
    const limit = number("limit", 1, 50, true) ?? 20;
    const skip = number("cursor", 0, Number.MAX_SAFE_INTEGER, true) ?? 0;
    if (Object.keys(fields).length > 0) return fail(422, "validation_error", "Some fields are invalid.", fields);

    const rows: SearchResult[] = [];
    for (const c of searchableCandidates()) {
      if (c.completeness < MIN_SEARCHABLE) continue;
      if (availability && AVAILABILITY_RANK[c.availability] > AVAILABILITY_RANK[availability as Availability]) continue;
      if (location && c.location.trim().toLowerCase() !== location.toLowerCase()) continue;
      if (maxSalary !== undefined && c.expected_salary !== null && c.expected_salary > maxSalary) continue;
      const have = new Map(c.skills.map((skill) => [skill.name.toLowerCase(), skill.years]));
      const matched = skills.filter((name) => have.has(name));
      if (skills.length > 0 && matched.length === 0) continue;

      const f = {
        // Each asked skill: years over required years, at most 1; 1 when no years are required; 0 when missing.
        skills: skills.length === 0 ? 1 : skills.reduce((sum, name) => (have.has(name) ? sum + ((required.get(name) ?? 0) > 0 ? Math.min((have.get(name) ?? 0) / (required.get(name) ?? 1), 1) : 1) : sum), 0) / skills.length,
        experience: !minYears ? 1 : Math.min(c.years_experience / minYears, 1),
        location: 1,
        salary: maxSalary === undefined ? 1 : c.expected_salary === null ? 0.5 : 1,
        quality: c.completeness / 100,
      };
      const points = {
        skills: f.skills * WEIGHTS.skills,
        experience: f.experience * WEIGHTS.experience,
        location: f.location * WEIGHTS.location,
        salary: f.salary * WEIGHTS.salary,
        quality: f.quality * WEIGHTS.quality,
      };
      const round1 = (n: number) => Math.round(n * 10) / 10;
      rows.push({
        candidate_id: c.candidate_id,
        headline: c.headline,
        location: c.location,
        years_experience: c.years_experience,
        availability: c.availability,
        expected_salary: c.expected_salary,
        completeness: c.completeness,
        skills: [...c.skills].sort((a, b) => b.years - a.years || a.name.localeCompare(b.name)),
        match: {
          score: Math.round(Object.values(points).reduce((a, b) => a + b, 0)),
          skills: round1(points.skills),
          experience: round1(points.experience),
          location: round1(points.location),
          salary: round1(points.salary),
          quality: round1(points.quality),
          matched_skills: matched,
        },
      });
    }
    rows.sort((a, b) => b.match.score - a.match.score || a.candidate_id.localeCompare(b.candidate_id));
    const items = rows.slice(skip, skip + limit);
    return json(200, { items, next_cursor: skip + limit < rows.length ? String(skip + limit) : null });
  }

  function candidateOf(user: StoredUser, id: string): MockCandidate | null {
    void user;
    return searchableCandidates().find((c) => c.candidate_id === id && c.completeness >= MIN_SEARCHABLE) ?? null;
  }

  function startUnlock(user: StoredUser, body: Record<string, unknown>): Response {
    const fields: Record<string, string> = {};
    for (const key of Object.keys(body)) if (!["candidate_id", "phone"].includes(key)) fields[key] = "This field is not allowed.";
    const phone = normalisePhone(String(body.phone ?? ""));
    if (!phone) fields.phone = "Enter a valid Kenyan phone number.";
    if (typeof body.candidate_id !== "string") fields.candidate_id = "This is required.";
    if (Object.keys(fields).length > 0) return fail(422, "validation_error", "Some fields are invalid.", fields);

    const candidateId = body.candidate_id as string;
    if (!candidateOf(user, candidateId)) return fail(404, "not_found", "We couldn't find that candidate.");
    if (unlockedBy(user.id).includes(candidateId)) {
      return fail(409, "conflict", "You have already unlocked this candidate.");
    }
    const mine = myPayments(user.id).filter((payment) => payment.candidate_id === candidateId);
    if (mine.some((payment) => payment.status === "needs_review")) {
      return fail(409, "conflict", "A payment for this candidate is being checked.");
    }
    const running = mine.find((payment) => payment.status === "pending" && now() < payment.expires_at);
    if (running) {
      return json(200, { payment_id: running.id, status: "pending", amount_kes: MOCK_FEE_KES, expires_at: new Date(running.expires_at).toISOString() });
    }
    const recent = myPayments(user.id).filter((payment) => now() - payment.created_at < 10 * 60_000);
    if (recent.length >= NEW_PAYMENTS_PER_10_MIN) return tooMany("Too many payments started. Try again in a few minutes.", 300);

    const plan = planFor(phone!);
    const created = now();
    const payment: MockPayment = {
      id: crypto.randomUUID(),
      employer_id: user.id,
      candidate_id: candidateId,
      phone: phone!,
      created_at: created,
      expires_at: created + STK_WINDOW_MS,
      settle_at: plan.delay === null ? null : created + plan.delay,
      outcome: plan.outcome,
      status: "pending",
      failure_code: null,
    };
    if (phone!.endsWith("8")) {
      // The provider could not be reached: the payment is marked failed and the employer may try again at once.
      store.savePayments({ ...store.loadPayments(), [payment.id]: { ...payment, status: "failed", failure_code: "provider_error" } });
      return fail(502, "provider_unavailable", "We could not reach M-Pesa. Please try again.");
    }
    store.savePayments({ ...store.loadPayments(), [payment.id]: payment });
    return json(201, { payment_id: payment.id, status: "pending", amount_kes: MOCK_FEE_KES, expires_at: new Date(payment.expires_at).toISOString() });
  }

  // ----- Employer jobs -----
  const jobSerial = { n: 0 };
  const newJobId = () => `00000000-0000-4000-9000-${String(now() % 1_000_000_000).padStart(9, "0")}${String(jobSerial.n++ % 1000).padStart(3, "0")}`;

  function jobRoutes(user: StoredUser, method: string, path: string, query: URLSearchParams, body: Record<string, unknown>): Response | null {
    const match = path.match(/^\/employers\/me\/jobs(?:\/([^/]+?)(?:\/(publish|close|applications))?)?$/);
    if (!match) return null;
    const blocked = employerOnly(user);
    if (blocked) return blocked;
    const all = store.loadJobs();
    const mine = all[user.id] ?? [];
    const save = (rows: Job[]) => store.saveJobs({ ...all, [user.id]: rows });
    const [, rawId, action] = match;

    if (!rawId) {
      if (method === "POST") {
        const fields = checkJob(body);
        if (Object.keys(fields).length > 0) return fail(422, "validation_error", "Please fix the highlighted fields.", fields);
        const stamp = new Date(now()).toISOString();
        const job: Job = { id: newJobId(), ...normaliseJob(body), status: "draft", applicant_count: 0, created_at: stamp, updated_at: stamp };
        save([...mine, job]);
        return json(201, job);
      }
      if (method === "GET") {
        const limit = Number(query.get("limit") ?? 20);
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) return fail(422, "validation_error", "Some fields are invalid.", { limit: "Use a number from 1 to 100." });
        const skip = Number(query.get("cursor") ?? 0) || 0;
        const newest = [...mine].reverse();
        const items: JobSummary[] = newest.slice(skip, skip + limit).map((row) => ({
          id: row.id,
          title: row.title,
          location: row.location,
          min_experience_years: row.min_experience_years,
          salary_max: row.salary_max,
          status: row.status,
          applicant_count: row.applicant_count,
          created_at: row.created_at,
        }));
        return json(200, { items, next_cursor: skip + limit < newest.length ? String(skip + limit) : null });
      }
      return null;
    }

    const id = decodeURIComponent(rawId);
    const job = mine.find((row) => row.id === id);
    if (!job) return fail(404, "not_found", "We couldn't find that job.");
    const replace = (next: Job) => {
      save(mine.map((row) => (row.id === id ? next : row)));
      return json(200, next);
    };
    const stamp = () => new Date(now()).toISOString();

    if (!action && method === "GET") return json(200, job);
    if (!action && method === "PUT") {
      const fields = checkJob(body);
      if (Object.keys(fields).length > 0) return fail(422, "validation_error", "Please fix the highlighted fields.", fields);
      if (job.status === "closed") return fail(409, "conflict", "A closed job cannot be changed.");
      if (job.status === "open" && (typeof body.description !== "string" || body.description.trim() === "")) {
        return fail(422, "validation_error", "A published job needs a description.", { description: "A published job needs a description." });
      }
      return replace({ ...job, ...normaliseJob(body), updated_at: stamp() });
    }
    if (action === "publish" && method === "POST") {
      if (job.status !== "draft") return fail(409, "conflict", job.status === "open" ? "This job is already published." : "A closed job cannot be published again.");
      const fields: Record<string, string> = {};
      if (!job.title.trim()) fields.title = "Add a job title before publishing.";
      if (!job.description.trim()) fields.description = "Add a description before publishing.";
      if (Object.keys(fields).length > 0) return fail(422, "validation_error", "This job is not ready to publish.", fields);
      const seeds = options.seedApplicants ? seedApplicants(job) : [];
      if (seeds.length > 0) store.saveApplications([...store.loadApplications(), ...seeds]);
      return replace({ ...job, status: "open", applicant_count: job.applicant_count + seeds.length, updated_at: stamp() });
    }
    if (action === "close" && method === "POST") {
      if (job.status !== "open") return fail(409, "conflict", job.status === "draft" ? "Only a published job can be closed." : "This job is already closed.");
      return replace({ ...job, status: "closed", updated_at: stamp() });
    }
    if (action === "applications" && method === "GET") return applicantsOf(job, query);
    return null;
  }

  // ----- Seeker: the public job board, apply, my applications -----
  const boardAsks: number[] = [];
  const BOARD_LIMIT_PER_MINUTE = 60;
  const applicationSerial = { n: 0 };

  /** Every job on the pretend server with its employer: the ones employers wrote, then the made-up open ones. */
  function everyJob(): BoardJob[] {
    const people = users();
    const real: BoardJob[] = Object.entries(store.loadJobs()).flatMap(([employerId, rows]) => {
      const owner = people.find((person) => person.id === employerId);
      // An employer who is not approved (any more) has no jobs on the board.
      if (!owner || owner.approval_status !== "approved") return [];
      return rows.map((job) => ({ job, employer_id: employerId, company_name: companyOf(employerId).company_name, seeded: false }));
    });
    return [...real, ...SEED_BOARD_JOBS];
  }
  const openJobs = () => everyJob().filter((entry) => entry.job.status === "open");

  /** The contract's 60 a minute for the two public routes, across all callers. */
  function boardBusy(): Response | null {
    const time = now();
    while (boardAsks.length > 0 && time - boardAsks[0] >= 60_000) boardAsks.shift();
    if (boardAsks.length >= BOARD_LIMIT_PER_MINUTE) {
      return tooMany("Too many requests. Please wait a moment and try again.", Math.max(1, Math.ceil((60_000 - (time - boardAsks[0])) / 1000)));
    }
    boardAsks.push(time);
    return null;
  }

  /** GET /jobs and GET /jobs/{id}: public, so no login. */
  function publicBoard(path: string, query: URLSearchParams): Response | null {
    const match = path.match(/^\/jobs(?:\/([^/]+))?$/);
    if (!match) return null;
    const busy = boardBusy();
    if (busy) return busy;
    if (match[1]) {
      const id = decodeURIComponent(match[1]);
      const entry = openJobs().find((row) => row.job.id === id);
      if (!entry) return fail(404, "not_found", "We couldn't find that job.");
      return json(200, { ...toPublic(entry), description: entry.job.description });
    }
    const fields: Record<string, string> = {};
    const q = (query.get("q") ?? "").trim();
    if (q.length > JOB_BROWSE_LIMITS.q) fields.q = `Use ${JOB_BROWSE_LIMITS.q} characters or fewer.`;
    const limit = Number(query.get("limit") ?? 20);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) fields.limit = "Use a number from 1 to 100.";
    if (Object.keys(fields).length > 0) return fail(422, "validation_error", "Some fields are invalid.", fields);
    const params = { q, location: (query.get("location") ?? "").trim(), skill: (query.get("skill") ?? "").trim() };
    const rows = openJobs()
      .filter((entry) => matchesBrowse(entry.job, params))
      .map(toPublic)
      .sort(newestFirst);
    const skip = Number(query.get("cursor") ?? 0) || 0;
    return json(200, { items: rows.slice(skip, skip + limit), next_cursor: skip + limit < rows.length ? String(skip + limit) : null });
  }

  /** POST /jobs/{id}/apply and GET /seekers/me/applications. Seekers only. */
  function seekerRoutes(user: StoredUser, method: string, path: string, query: URLSearchParams): Response | null {
    const apply = path.match(/^\/jobs\/([^/]+)\/apply$/);
    const mine = path === "/seekers/me/applications";
    if (!apply && !mine) return null;
    if (user.role !== "seeker") return fail(403, "forbidden", "Only job seekers can use this.");
    const all = store.loadApplications();

    if (apply && method === "POST") {
      const id = decodeURIComponent(apply[1]);
      // A draft, a closed job and an unknown one all look the same: 404.
      const entry = openJobs().find((row) => row.job.id === id);
      if (!entry) return fail(404, "not_found", "We couldn't find that job.");
      if (all.some((row) => row.seeker_id === user.id && row.job_id === id)) return fail(409, "conflict", "You have already applied for this job.");
      const created_at = new Date(now()).toISOString();
      const row: MockApplication = {
        id: `00000000-0000-4000-9a00-${String(now() % 1_000_000_000).padStart(9, "0")}${String(applicationSerial.n++ % 1000).padStart(3, "0")}`,
        seeker_id: user.id,
        job_id: id,
        status: "submitted",
        created_at,
      };
      store.saveApplications([...all, row]);
      // The employer's count goes up with it. (A made-up job has no employer to show it to.)
      if (!entry.seeded) {
        const jobs = store.loadJobs();
        store.saveJobs({
          ...jobs,
          [entry.employer_id]: (jobs[entry.employer_id] ?? []).map((job) => (job.id === id ? { ...job, applicant_count: job.applicant_count + 1 } : job)),
        });
      }
      return json(201, { id: row.id, job_id: row.job_id, status: row.status, created_at: row.created_at });
    }

    if (mine && method === "GET") {
      const limit = Number(query.get("limit") ?? 20);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) return fail(422, "validation_error", "Some fields are invalid.", { limit: "Use a number from 1 to 100." });
      const jobs = new Map(everyJob().map((entry) => [entry.job.id, entry]));
      const rows = all
        .filter((row) => row.seeker_id === user.id)
        .sort(newestFirst)
        .flatMap((row) => {
          const entry = jobs.get(row.job_id);
          if (!entry) return [];
          return [{ id: row.id, job_id: row.job_id, status: row.status, created_at: row.created_at, job_title: entry.job.title, company_name: entry.company_name ?? "", job_status: entry.job.status }];
        });
      const skip = Number(query.get("cursor") ?? 0) || 0;
      return json(200, { items: rows.slice(skip, skip + limit), next_cursor: skip + limit < rows.length ? String(skip + limit) : null });
    }
    return null;
  }

  function employerRoutes(user: StoredUser, method: string, path: string, query: URLSearchParams, body: Record<string, unknown>): Response | null {
    const jobs = jobRoutes(user, method, path, query, body);
    if (jobs) return jobs;
    const isSearchRoute = path === "/search/candidates" || path.startsWith("/candidates/") || path.startsWith("/payments/");
    if (!isSearchRoute) return null;
    const blocked = employerOnly(user);
    if (blocked) return blocked;

    if (method === "GET" && path === "/search/candidates") return search(user, query);

    const one = path.match(/^\/candidates\/([^/]+)(\/contact)?$/);
    if (method === "GET" && one) {
      const id = decodeURIComponent(one[1]);
      const c = candidateOf(user, id);
      const unlocked = unlockedBy(user.id).includes(id);
      if (one[2]) {
        // Unknown and locked look the same, so nothing is revealed.
        if (!c || !unlocked) return fail(403, "not_unlocked", "Unlock this candidate to see their contact details.");
        return json(200, { email: c.email, phone: c.phone });
      }
      if (!c) return fail(404, "not_found", "We couldn't find that candidate.");
      // Built field by field: the profile never carries the contact details.
      const profile: Candidate = {
        candidate_id: c.candidate_id,
        headline: c.headline,
        summary: c.summary,
        location: c.location,
        expected_salary: c.expected_salary,
        availability: c.availability,
        years_experience: c.years_experience,
        completeness: c.completeness,
        skills: c.skills,
        experience: [...c.experience].sort((a, b) => b.start.localeCompare(a.start)),
        education: [...c.education].sort((a, b) => (b.start ?? "").localeCompare(a.start ?? "")),
        has_cv: c.has_cv,
        unlocked,
      };
      return json(200, profile);
    }

    if (method === "GET" && path === "/payments/unlock-price") return json(200, { amount_kes: MOCK_FEE_KES });
    if (method === "POST" && path === "/payments/stk") return startUnlock(user, body);
    const status = path.match(/^\/payments\/([^/]+)\/status$/);
    if (method === "GET" && status) {
      const payment = store.loadPayments()[decodeURIComponent(status[1])];
      if (!payment || payment.employer_id !== user.id) return fail(404, "not_found", "We couldn't find that payment.");
      return json(200, statusBody(settle(payment)));
    }
    return null;
  }

  // ----- The seeker's AI helper -----
  const aiBusy = new Set<string>();
  const aiDelay = options.aiDelay ?? 2500;
  const monthKey = () => new Date(now()).toISOString().slice(0, 7);
  const nextMonth = () => {
    const d = new Date(now());
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  };
  const FEATURE_WORDS: Record<AiFeature, string> = { review: "CV reviews", rewrite: "CV rewrites", create: "CV creates", jobdraft: "job drafts", summary: "candidate summaries", adminsummary: "employer summaries" };

  function consentBody(user: StoredUser) {
    const ai = store.loadAi();
    const mine = ai.consent[user.id];
    const available = ai.mode !== "disabled" && ai.mode !== "budget";
    return {
      consented: Boolean(mine),
      summaries_consented: mine?.version === AI_VERSION,
      consented_at: mine?.at ?? null,
      version: mine?.version ?? null,
      current_version: AI_VERSION,
      text: AI_TEXT,
      available,
    };
  }

  const usageOf = (user: StoredUser, feature: AiFeature) => {
    const used = store.loadAi().used[user.id]?.[`${monthKey()}:${feature}`] ?? 0;
    return { used_this_month: used, limit_per_month: AI_LIMITS[feature], remaining: Math.max(0, AI_LIMITS[feature] - used) };
  };

  const limitReached = (feature: AiFeature) => {
    const when = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "long", year: "numeric", timeZone: "UTC" }).format(nextMonth());
    return new Response(
      JSON.stringify({ error: { code: "ai_limit_reached", message: `You have used all ${AI_LIMITS[feature]} of your ${FEATURE_WORDS[feature]} for this month. Your allowance starts again on ${when}.` } } satisfies ErrorBody),
      { status: 429, headers: { "Content-Type": "application/json", "Retry-After": String(Math.max(1, Math.round((nextMonth() - now()) / 1000))) } },
    );
  };
  const busyResponse = () =>
    new Response(JSON.stringify({ error: { code: "ai_busy", message: "You already have an AI request running. Wait for it to finish, then try again." } } satisfies ErrorBody), {
      status: 429,
      headers: { "Content-Type": "application/json", "Retry-After": "10" },
    });

  /** POST /ai/jobs/draft: approved employers. Same switch and failure order as the seeker helper, but no consent step. */
  async function jobDraft(user: StoredUser, method: string, path: string, body: Record<string, unknown>): Promise<Response | null> {
    if (method !== "POST" || path !== "/ai/jobs/draft") return null;
    if (user.role !== "employer") return fail(403, "forbidden", "Only employers can use this.");
    const blocked = employerOnly(user);
    if (blocked) return blocked;
    const state = store.loadAi();
    // A phrase such as [demo:error] in the duties forces one failure for this request.
    const phrase = typeof body.duties === "string" ? /\[demo:(\w+)\]/.exec(body.duties)?.[1] : undefined;
    const mode = phrase ?? state.mode;
    if (mode === "disabled") return fail(503, "ai_disabled", "The AI helper is switched off at the moment. Please try again later.");
    if (mode === "budget") return fail(503, "ai_budget_reached", "The AI helper has reached its limit for this month. It will be back next month.");
    if (usageOf(user, "jobdraft").remaining === 0 || mode === "limit") return limitReached("jobdraft");
    if (aiBusy.has(user.id) || mode === "busy") return busyResponse();
    const fields = checkDraftNotes(body);
    if (Object.keys(fields).length > 0) return fail(422, "validation_error", "Some fields are invalid.", fields);

    aiBusy.add(user.id);
    try {
      if (aiDelay > 0) await new Promise((resolve) => setTimeout(resolve, aiDelay));
      if (mode === "unavailable") return fail(503, "ai_unavailable", "The AI helper is busy or not reachable right now. Please try again in a few minutes.");
      if (mode === "error") return fail(502, "ai_error", "The AI helper could not finish this request. Please try again later.");
      if (mode === "bad_output") return fail(502, "ai_bad_output", "The AI helper did not give a usable answer this time. Please try again.");
      const key = `${monthKey()}:jobdraft`;
      const fresh = store.loadAi();
      store.saveAi({ ...fresh, used: { ...fresh.used, [user.id]: { ...fresh.used[user.id], [key]: (fresh.used[user.id]?.[key] ?? 0) + 1 } } });
      const notes = { ...(body as { role: string; duties: string }), duties: String(body.duties).replace(/\[demo:\w+\]/g, "") } as Parameters<typeof buildJobDraft>[0];
      const draft: AiJobDraft = { ...buildJobDraft(notes), usage: usageOf(user, "jobdraft") };
      return json(200, draft);
    } finally {
      aiBusy.delete(user.id);
    }
  }

  /**
   * POST /admin/ai/employers/{id}/summary: admins only. Advisory: it reads the company profile and writes a
   * short summary and flags. It changes nothing (no approval status, no reason, no audit row): the only write
   * is the usage count. The same demo switch as the other helpers forces the same failures.
   */
  async function summariseEmployer(user: StoredUser, method: string, employerId: string): Promise<Response | null> {
    if (method !== "POST") return null;
    if (user.role !== "admin") return fail(403, "forbidden", "Only admins can use this.");
    const state = store.loadAi();
    const mode = state.mode;
    if (mode === "disabled") return fail(503, "ai_disabled", "The AI helper is switched off at the moment. Please try again later.");
    if (mode === "budget") return fail(503, "ai_budget_reached", "The AI helper has reached its limit for this month. It will be back next month.");
    if (usageOf(user, "adminsummary").remaining === 0 || mode === "limit") return limitReached("adminsummary");
    if (aiBusy.has(user.id) || mode === "busy") return busyResponse();
    const target = users().find((person) => person.id === employerId && person.role === "employer");
    if (!target) return fail(404, "not_found", "We couldn't find that employer.");

    aiBusy.add(user.id);
    try {
      if (aiDelay > 0) await new Promise((resolve) => setTimeout(resolve, aiDelay));
      if (mode === "unavailable") return fail(503, "ai_unavailable", "The AI helper is busy or not reachable right now. Please try again in a few minutes.");
      if (mode === "error") return fail(502, "ai_error", "The AI helper could not finish this request. Please try again later.");
      if (mode === "bad_output") return fail(502, "ai_bad_output", "The AI helper did not give a usable answer this time. Please try again.");
      const key = `${monthKey()}:adminsummary`;
      const fresh = store.loadAi();
      store.saveAi({ ...fresh, used: { ...fresh.used, [user.id]: { ...fresh.used[user.id], [key]: (fresh.used[user.id]?.[key] ?? 0) + 1 } } });
      // The email goes in only so its domain can be checked. Neither it nor the phone is in the answer.
      return json(200, { ...buildEmployerSummary(target.id, target.email, companyOf(target.id)), usage: usageOf(user, "adminsummary") });
    } finally {
      aiBusy.delete(user.id);
    }
  }

  /**
   * POST /ai/candidates/{id}/summary: approved employers. The rule-based reasons are always built; the AI
   * summary only when the candidate agreed. An answer is kept per employer, candidate and job, and served again
   * free and at once until the profile or the job changes. The demo switch forces the same failures as the
   * other helpers.
   */
  async function candidateSummary(user: StoredUser, method: string, candidateId: string, body: Record<string, unknown>): Promise<Response | null> {
    if (method !== "POST") return null;
    const blocked = employerOnly(user);
    if (blocked) return blocked;
    const state = store.loadAi();
    const mode = state.mode;
    if (mode === "disabled") return fail(503, "ai_disabled", "The AI helper is switched off at the moment. Please try again later.");
    if (mode === "budget") return fail(503, "ai_budget_reached", "The AI helper has reached its limit for this month. It will be back next month.");

    const jobId = typeof body.job_id === "string" ? body.job_id : "";
    const job = (store.loadJobs()[user.id] ?? []).find((row) => row.id === jobId);
    const candidate = candidateOf(user, candidateId);
    const key = `${user.id}:${candidateId}:${jobId}`;
    const seen = Boolean(job && candidate && state.summarised?.[key] === fingerprint(candidate, job));

    if (mode === "limit" || (!seen && usageOf(user, "summary").remaining === 0)) return limitReached("summary");
    if (mode === "busy" || (!seen && aiBusy.has(user.id))) return busyResponse();

    if (!jobId) return fail(422, "validation_error", "Some fields are invalid.", { job_id: "Choose one of your jobs." });
    if (!job) return fail(404, "not_found", "We couldn't find that job.");
    if (!candidate) return fail(404, "not_found", "We couldn't find that candidate.");

    const why = buildWhy(candidate, job);
    const agreed = !SEED_NOT_AGREED.has(candidateId) && (MOCK_CANDIDATES.some((c) => c.candidate_id === candidateId) || state.consent[candidateId]?.version === AI_VERSION);
    const answer = { candidate_id: candidateId, job_id: jobId, why };
    if (!agreed) {
      // Nothing goes to the AI and nothing is counted.
      return json(200, { ...answer, ai_summary_available: false, unavailable_reason: "candidate_has_not_agreed", summary: null, cached: false, usage: null });
    }
    if (seen) {
      return json(200, { ...answer, ai_summary_available: true, unavailable_reason: null, summary: buildAiSummary(candidate, job, why), cached: true, usage: null });
    }

    aiBusy.add(user.id);
    try {
      if (aiDelay > 0) await new Promise((resolve) => setTimeout(resolve, aiDelay));
      if (mode === "unavailable") return fail(503, "ai_unavailable", "The AI helper is busy or not reachable right now. Please try again in a few minutes.");
      if (mode === "error") return fail(502, "ai_error", "The AI helper could not finish this request. Please try again later.");
      if (mode === "bad_output") return fail(502, "ai_bad_output", "The AI helper did not give a usable answer this time. Please try again.");
      const usedKey = `${monthKey()}:summary`;
      const fresh = store.loadAi();
      store.saveAi({
        ...fresh,
        used: { ...fresh.used, [user.id]: { ...fresh.used[user.id], [usedKey]: (fresh.used[user.id]?.[usedKey] ?? 0) + 1 } },
        summarised: { ...fresh.summarised, [key]: fingerprint(candidate, job) },
      });
      return json(200, { ...answer, ai_summary_available: true, unavailable_reason: null, summary: buildAiSummary(candidate, job, why), cached: false, usage: usageOf(user, "summary") });
    } finally {
      aiBusy.delete(user.id);
    }
  }

  async function ai(user: StoredUser, method: string, path: string, body: Record<string, unknown>): Promise<Response | null> {
    if (!path.startsWith("/ai/")) return null;
    if (user.role !== "seeker") return fail(403, "forbidden", "Only job seekers can use this.");
    const state = store.loadAi();

    if (path === "/ai/consent") {
      if (method === "GET") return json(200, consentBody(user));
      if (method === "POST") {
        if (body.agree !== true) return fail(422, "validation_error", "Please agree to continue.", { agree: "This must be true." });
        const had = state.consent[user.id];
        const keep = had?.version === AI_VERSION ? had : { version: AI_VERSION, at: new Date(now()).toISOString() };
        store.saveAi({ ...state, consent: { ...state.consent, [user.id]: keep } });
        return json(200, consentBody(user));
      }
    }

    const feature: AiFeature | null =
      method === "POST" && path === "/ai/cv/review" ? "review" : method === "POST" && path === "/ai/cv/rewrite" ? "rewrite" : method === "POST" && path === "/ai/cv/create" ? "create" : null;
    if (!feature) return null;

    // The contract's order: switched off, consent, budget, allowance, one at a time, then the input.
    const phrase = typeof body.history === "string" ? /\[demo:(\w+)\]/.exec(body.history)?.[1] : undefined;
    const mode = phrase ?? state.mode;
    if (mode === "disabled") return fail(503, "ai_disabled", "The AI helper is switched off at the moment. Please try again later.");
    if (!state.consent[user.id] || mode === "consent") {
      return fail(403, "ai_consent_required", "Please agree to the AI helper terms first (POST /api/ai/consent).");
    }
    if (mode === "budget") return fail(503, "ai_budget_reached", "The AI helper has reached its limit for this month. It will be back next month.");
    const usage = usageOf(user, feature);
    if (usage.remaining === 0 || mode === "limit") return limitReached(feature);
    if (aiBusy.has(user.id) || mode === "busy") return busyResponse();

    // Input problems.
    const profile = store.loadProfiles()[user.id];
    if (feature !== "create") {
      if (!profile?.cv) return fail(404, "not_found", "Upload your CV first, then try again.");
      if (/scan/i.test(profile.cv.filename)) {
        return fail(422, "validation_error", "This CV looks like a scan with no text we can read. Upload a PDF or Word file where the text can be selected.");
      }
    } else {
      const fields: Record<string, string> = {};
      for (const key of Object.keys(body)) if (!["name", "history", "education", "skills"].includes(key)) fields[key] = "This field is not allowed.";
      const name = String(body.name ?? "").trim();
      if (!name || name.length > 100) fields.name = "Enter a name of 1 to 100 characters.";
      const history = String(body.history ?? "").trim();
      if (!history || history.length > 6000) fields.history = "Enter 1 to 6,000 characters.";
      if (String(body.education ?? "").length > 3000) fields.education = "Use 3,000 characters or fewer.";
      if (!Array.isArray(body.skills) || body.skills.length > 40 || body.skills.some((s) => typeof s !== "string" || s.length > 80)) {
        fields.skills = "Give up to 40 skills of up to 80 characters each.";
      }
      if (Object.keys(fields).length > 0) return fail(422, "validation_error", "Some fields are invalid.", fields);
    }

    // The "thinking" time. Failures here are our side of things and are never counted.
    aiBusy.add(user.id);
    try {
      if (aiDelay > 0) await new Promise((resolve) => setTimeout(resolve, aiDelay));
      if (mode === "unavailable") return fail(503, "ai_unavailable", "The AI helper is busy or not reachable right now. Please try again in a few minutes.");
      if (mode === "error") return fail(502, "ai_error", "The AI helper could not finish this request. Please try again later.");
      if (mode === "bad_output") return fail(502, "ai_bad_output", "The AI helper did not give a usable answer this time. Please try again.");
      const key = `${monthKey()}:${feature}`;
      const fresh = store.loadAi();
      store.saveAi({ ...fresh, used: { ...fresh.used, [user.id]: { ...fresh.used[user.id], [key]: (fresh.used[user.id]?.[key] ?? 0) + 1 } } });
      const after = usageOf(user, feature);
      if (feature === "review") return json(200, { suggestions: buildReview(profile), usage: after });
      const cv =
        feature === "rewrite"
          ? buildRewrite(profile, user.full_name, user.email, user.phone)
          : buildCreate({ name: String(body.name), history: String(body.history).replace(/\[demo:\w+\]/g, ""), education: String(body.education ?? ""), skills: body.skills as string[] }, user.email, user.phone);
      return json(200, { ...cv, usage: after });
    } finally {
      aiBusy.delete(user.id);
    }
  }

  return async (input, init = {}) => {
    const method = (init.method ?? "GET").toUpperCase();
    const [path, queryString = ""] = input.replace(/^\/api/, "").split("?");
    const query = new URLSearchParams(queryString);
    const headers = new Headers(init.headers);
    const body =
      typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};

    // The fake storage takes the PUT itself. Like the real one it has no cookie and no CSRF.
    if (method === "PUT" && input.startsWith(MOCK_UPLOAD_PREFIX)) {
      return storePut(input, headers, init.body);
    }
    if (method === "PUT" && input.startsWith(MOCK_PHOTO_PREFIX)) {
      return photoPut(input, headers, init.body);
    }

    if (method === "POST" && path === "/auth/signup") return signup(body);
    if (method === "POST" && path === "/auth/login") return login(body);
    if (method === "POST" && path === "/auth/verify-email") return verifyEmail(body);
    if (method === "POST" && path === "/auth/reset-request") return resetRequest(body);
    if (method === "POST" && path === "/auth/reset") return resetPassword(body);

    // The public job board needs no login.
    if (method === "GET") {
      const board = publicBoard(path, query);
      if (board) return board;
    }

    const user = currentUser();
    if (!user) return fail(401, "unauthenticated", "Please log in to continue.");

    if (method !== "GET" && headers.get("X-CSRF-Token") !== csrfFor(user.id)) {
      return fail(403, "forbidden", "Your session check failed. Refresh the page and try again.");
    }

    const notices = announcementRoutes(user, method, path, query, body);
    if (notices) return notices;

    const chat = staffChatRoutes(user, method, path, query, body);
    if (chat) return chat;

    if (path.startsWith("/superadmin/")) {
      if (user.role !== "superadmin") return fail(403, "forbidden", "Only superadmins can use this.");
      const answer = superadminRoutes(user.id, method, path, query, body);
      if (answer) return answer;
    }

    // Like the backend, a superadmin may read the admin totals and lists, and approve or reject employers
    // (admin_read). Resolving a held payment and the AI tools stay admin only.
    const superadminDecision = method === "POST" && /^\/admin\/approvals\/[^/]+\/(approve|reject)$/.test(path);
    if (user.role === "superadmin" && (method === "GET" || superadminDecision) && path.startsWith("/admin/") && !path.startsWith("/admin/ai/")) {
      if (path === "/admin/stats") return adminStats();
      const answer = admin(method, path, query, body);
      if (answer) return answer;
    }

    if (path.startsWith("/admin/")) {
      if (path === "/admin/stats" && method === "GET" && user.role === "admin") return adminStats();
      if (user.role !== "admin") return fail(403, "forbidden", "Only admins can use this.");
      const answer = admin(method, path, query, body);
      if (answer) return answer;
    }

    const applying = seekerRoutes(user, method, path, query);
    if (applying) return applying;

    const talent = employerRoutes(user, method, path, query, body);
    if (talent) return talent;

    // Only this one path waits here, so other calls reach the helper in the same tick as before.
    if (path === "/ai/jobs/draft") return (await jobDraft(user, method, path, body)) ?? fail(404, "not_found", "We couldn't find that.");

    const employerSummary = path.match(/^\/admin\/ai\/employers\/([^/]+)\/summary$/);
    if (employerSummary) return (await summariseEmployer(user, method, decodeURIComponent(employerSummary[1]))) ?? fail(404, "not_found", "We couldn't find that.");

    const summarise = path.match(/^\/ai\/candidates\/([^/]+)\/summary$/);
    if (summarise) return (await candidateSummary(user, method, decodeURIComponent(summarise[1]), body)) ?? fail(404, "not_found", "We couldn't find that.");

    const helper = await ai(user, method, path, body);
    if (helper) return helper;

    if (method === "POST" && path === "/auth/resend-verification") {
      // 3 per hour per user. The answer never says whether the email was already verified.
      const recent = (resendAsks.get(user.id) ?? []).filter((time) => now() - time < HOUR_MS);
      if (recent.length >= RESEND_LIMIT_PER_HOUR) {
        return fail(429, "rate_limited", "Too many attempts. Try again later.");
      }
      resendAsks.set(user.id, [...recent, now()]);
      return json(202, { status: "accepted" });
    }

    if (path.startsWith("/seekers/me/cv")) {
      if (user.role !== "seeker") return fail(403, "forbidden", "Only job seekers can use this.");
      if (method === "POST" && path === "/seekers/me/cv/upload-url") return cvUploadUrl(user, body);
      if (method === "POST" && path === "/seekers/me/cv/confirm") return cvConfirm(user);
      if (method === "GET" && path === "/seekers/me/cv/download-url") {
        const cv = store.loadProfiles()[user.id]?.cv;
        if (!cv) return fail(404, "not_found", "You have not uploaded a CV.");
        return json(200, { download_url: MOCK_DOWNLOAD_URL, expires_in: 300 });
      }
      if (method === "DELETE" && path === "/seekers/me/cv") return cvDelete(user);
    }

    if (path.startsWith("/seekers/me/photo")) {
      if (user.role !== "seeker") return fail(403, "forbidden", "Only job seekers can use this.");
      if (method === "POST" && path === "/seekers/me/photo/upload-url") return photoUploadUrl(user, body);
      if (method === "POST" && path === "/seekers/me/photo/confirm") return photoConfirm(user);
      if (method === "DELETE" && path === "/seekers/me/photo") return photoDelete(user);
    }

    if (path === "/employers/me") {
      // Any approval status: a pending employer can fill the profile in while waiting.
      if (user.role !== "employer") return fail(403, "forbidden", "Only employers can use this.");
      const companies = store.loadCompanies();
      if (method === "GET") {
        const saved = companies[user.id];
        if (saved) return json(200, saved);
        // The demo employer starts with only the company name, so progress is visible.
        return json(200, SEED_COMPANIES[user.id] ?? EMPTY_COMPANY);
      }
      if (method === "PUT") {
        const fields = checkCompany(body);
        if (Object.keys(fields).length > 0) {
          return fail(422, "validation_error", "Please fix the highlighted fields.", fields);
        }
        const saved: CompanyProfile = { ...EMPTY_COMPANY };
        for (const key of Object.keys(EMPTY_COMPANY) as (keyof CompanyProfile)[]) {
          const value = body[key];
          saved[key] = typeof value === "string" ? value.trim() : "";
        }
        store.saveCompanies({ ...companies, [user.id]: saved });
        return json(200, saved);
      }
    }

    if (path === "/seekers/me") {
      if (user.role !== "seeker") {
        return fail(403, "forbidden", "Only job seekers can use this.");
      }
      const profiles = store.loadProfiles();
      if (method === "GET") {
        const saved = profiles[user.id];
        // Profiles saved before the CV existed have no `cv` key.
        if (saved) return json(200, { ...saved, cv: saved.cv ?? null, photo: saved.photo ?? null });
        return json(200, { ...EMPTY_PROFILE, completeness: 0, cv: null, photo: null });
      }
      if (method === "PUT") {
        const fields = checkProfile(body);
        if (Object.keys(fields).length > 0) {
          const contact = Object.entries(fields).find(([, message]) => message.startsWith("This looks like it contains"));
          return fail(
            422,
            "validation_error",
            contact
              ? "Your profile text contains a phone number, email address, link or social media handle. Please remove it. Employers get your contact details from Apptitude once they unlock your profile."
              : "Please fix the highlighted fields.",
            fields,
          );
        }
        // Keep only the contract keys. Completeness is read only and always worked out here.
        const input = body as unknown as SeekerProfileInput;
        const built: SeekerProfile = {
          headline: input.headline.trim(),
          summary: input.summary.trim(),
          location: input.location.trim(),
          expected_salary: input.expected_salary ?? null,
          availability: input.availability,
          skills: input.skills.map((skill) => ({ name: skill.name.trim().toLowerCase(), years: skill.years })),
          experience: input.experience.map((job) => ({
            company: job.company.trim(),
            title: job.title.trim(),
            start: job.start,
            end: job.end ?? null,
            description: job.description ?? "",
          })),
          education: input.education.map((item) => ({
            school: item.school.trim(),
            qualification: item.qualification.trim(),
            start: item.start ?? null,
            end: item.end ?? null,
          })),
          completeness: 0,
          // Neither completeness nor cv can be set here: the CV only changes through the CV calls.
          cv: profiles[user.id]?.cv ?? null,
          // Nor the photo: it only changes through the photo calls.
          photo: profiles[user.id]?.photo ?? null,
        };
        built.completeness = mockCompleteness(built, built.cv !== null);
        const saved = sortProfile(built);
        store.saveProfiles({ ...profiles, [user.id]: saved });
        return json(200, saved);
      }
    }

    if (method === "GET" && path === "/auth/me") {
      return json(200, { user: publicUser(user), csrf_token: csrfFor(user.id) });
    }
    if (method === "POST" && path === "/auth/logout") {
      store.setSession(null);
      return new Response(null, { status: 204 });
    }
    return fail(404, "not_found", "We couldn't find that.");
  };
}

/** In-memory store, used in tests. */
export function createMemoryStore(): MockStore {
  let saved: StoredUser[] | null = null;
  let session: string | null = null;
  let profiles: Record<string, SeekerProfile> = {};
  let companies: Record<string, CompanyProfile> = {};
  let payments: Record<string, MockPayment> = {};
  let unlocks: Record<string, string[]> = {};
  let ai: AiState = EMPTY_AI;
  let jobs: Record<string, Job[]> = {};
  let applications: MockApplication[] = [];
  let announcements: MockAnnouncements = EMPTY_ANNOUNCEMENTS;
  let chat: MockChat = EMPTY_CHAT;
  return {
    loadChat: () => chat,
    saveChat: (next) => {
      chat = next;
    },
    loadAnnouncements: () => announcements,
    saveAnnouncements: (next) => {
      announcements = next;
    },
    loadApplications: () => applications,
    saveApplications: (next) => {
      applications = next;
    },
    loadJobs: () => jobs,
    saveJobs: (next) => {
      jobs = next;
    },
    loadAi: () => ai,
    saveAi: (next) => {
      ai = next;
    },
    loadPayments: () => payments,
    savePayments: (next) => {
      payments = next;
    },
    loadUnlocks: () => unlocks,
    saveUnlocks: (next) => {
      unlocks = next;
    },
    loadCompanies: () => companies,
    saveCompanies: (next) => {
      companies = next;
    },
    loadProfiles: () => profiles,
    saveProfiles: (next) => {
      profiles = next;
    },
    loadUsers: () => saved,
    saveUsers: (next) => {
      saved = next;
    },
    getSession: () => session,
    setSession: (id) => {
      session = id;
    },
  };
}

const COOKIE = "lily_mock_session";
const USERS_KEY = "lily_mock_users";
const PROFILES_KEY = "lily_mock_profiles";
const COMPANIES_KEY = "lily_mock_companies";
const PAYMENTS_KEY = "lily_mock_payments";
const UNLOCKS_KEY = "lily_mock_unlocks";
const AI_KEY = "lily_mock_ai";
const JOBS_KEY = "lily_mock_jobs";
const APPLICATIONS_KEY = "lily_mock_applications";
const ANNOUNCEMENTS_KEY = "lily_mock_announcements";
const CHAT_KEY = "lily_mock_staff_chat";

/** Browser store: accounts in localStorage, the fake session in a cookie. */
export function createBrowserStore(): MockStore {
  assertMockMode();
  const read = <T,>(key: string, empty: T): T => {
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : empty;
    } catch {
      return empty;
    }
  };
  const write = (key: string, value: unknown) => {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* Storage blocked: it only lasts for this page. */
    }
  };
  return {
    // The pretend payment table and unlocks: they survive a reload, so a late success still unlocks.
    loadPayments: () => read<Record<string, MockPayment>>(PAYMENTS_KEY, {}),
    savePayments: (next) => write(PAYMENTS_KEY, next),
    loadUnlocks: () => read<Record<string, string[]>>(UNLOCKS_KEY, {}),
    saveUnlocks: (next) => write(UNLOCKS_KEY, next),
    // The pretend jobs table survives a reload too.
    loadJobs: () => read<Record<string, Job[]>>(JOBS_KEY, {}),
    saveJobs: (next) => write(JOBS_KEY, next),
    loadApplications: () => read<MockApplication[]>(APPLICATIONS_KEY, []),
    saveApplications: (next) => write(APPLICATIONS_KEY, next),
    loadAnnouncements: () => ({ ...EMPTY_ANNOUNCEMENTS, ...read<Partial<MockAnnouncements>>(ANNOUNCEMENTS_KEY, {}) }),
    saveAnnouncements: (next) => write(ANNOUNCEMENTS_KEY, next),
    loadChat: () => ({ ...EMPTY_CHAT, ...read<Partial<MockChat>>(CHAT_KEY, {}) }),
    saveChat: (next) => write(CHAT_KEY, next),
    loadAi: () => ({ ...EMPTY_AI, ...read<Partial<AiState>>(AI_KEY, {}) }),
    saveAi: (next) => write(AI_KEY, next),
    // The pretend server database again: company profiles survive a reload in mock mode.
    loadCompanies() {
      try {
        const raw = window.localStorage.getItem(COMPANIES_KEY);
        return raw ? (JSON.parse(raw) as Record<string, CompanyProfile>) : {};
      } catch {
        return {};
      }
    },
    saveCompanies(next) {
      try {
        window.localStorage.setItem(COMPANIES_KEY, JSON.stringify(next));
      } catch {
        /* Storage blocked: the company profile only lasts for this page. */
      }
    },
    // This is the pretend server database, so profiles survive a reload in mock mode.
    // The app itself never keeps a profile in browser storage.
    loadProfiles() {
      try {
        const raw = window.localStorage.getItem(PROFILES_KEY);
        return raw ? (JSON.parse(raw) as Record<string, SeekerProfile>) : {};
      } catch {
        return {};
      }
    },
    saveProfiles(next) {
      try {
        window.localStorage.setItem(PROFILES_KEY, JSON.stringify(next));
      } catch {
        /* Storage blocked: the profile only lasts for this page. */
      }
    },
    loadUsers() {
      try {
        const raw = window.localStorage.getItem(USERS_KEY);
        return raw ? (JSON.parse(raw) as StoredUser[]) : null;
      } catch {
        return null;
      }
    },
    saveUsers(next) {
      try {
        window.localStorage.setItem(USERS_KEY, JSON.stringify(next));
      } catch {
        /* Storage blocked: the account only lasts for this page. */
      }
    },
    getSession() {
      const match = document.cookie.match(new RegExp(`(?:^|; )${COOKIE}=([^;]*)`));
      return match ? decodeURIComponent(match[1]) : null;
    },
    setSession(userId) {
      document.cookie = userId
        ? `${COOKIE}=${encodeURIComponent(userId)}; path=/; SameSite=Lax`
        : `${COOKIE}=; path=/; max-age=0; SameSite=Lax`;
    },
  };
}

/** Demo switch for the pretend AI (mock mode only): makes every helper call fail in a chosen way. */
export type AiDemo = { get(): Promise<{ mode: string }>; set(mode: string): Promise<{ mode: string }> };
export function aiDemoControl(store: MockStore): AiDemo {
  return {
    get: async () => ({ mode: store.loadAi().mode }),
    set: async (mode) => {
      if (!(AI_MODES as readonly string[]).includes(mode)) throw new Error("Unknown mode.");
      store.saveAi({ ...store.loadAi(), mode });
      return { mode };
    },
  };
}
