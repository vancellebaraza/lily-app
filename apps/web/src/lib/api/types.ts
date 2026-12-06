export type Role = "seeker" | "employer" | "admin" | "superadmin";
export type ApprovalStatus = "pending" | "approved" | "rejected" | null;

export type User = {
  id: string;
  email: string;
  full_name: string;
  phone: string;
  role: Role;
  email_verified: boolean;
  approval_status: ApprovalStatus;
};

export type AuthResponse = { user: User; csrf_token: string };

export type SignupInput = {
  email: string;
  password: string;
  full_name: string;
  /** 254 plus 9 digits. */
  phone: string;
  role: "seeker" | "employer";
};

export type LoginInput = { email: string; password: string };

export type ErrorCode =
  | "unauthenticated"
  | "forbidden"
  | "not_approved"
  | "not_found"
  | "conflict"
  | "validation_error"
  | "rate_limited"
  | "not_unlocked"
  | "provider_unavailable"
  | "ai_consent_required"
  | "ai_limit_reached"
  | "ai_busy"
  | "ai_disabled"
  | "ai_budget_reached"
  | "ai_unavailable"
  | "ai_error"
  | "ai_bad_output"
  /** Not from the API: the server could not be reached or sent something unreadable. */
  | "network_error";

export type ErrorBody = {
  error: { code: string; message: string; fields?: Record<string, string> };
};

export type StatusResponse<T extends string> = { status: T };

export type Availability = "now" | "1_month" | "3_months";

/** `years` can have one decimal place, for example 2.5. */
export type Skill = { name: string; years: number };
export type Experience = {
  company: string;
  title: string;
  start: string;
  end: string | null;
  description: string;
};
export type Education = {
  school: string;
  qualification: string;
  /** Optional. Left out of what we send when empty. */
  start?: string | null;
  end?: string | null;
};

export type SeekerProfileInput = {
  headline: string;
  summary: string;
  location: string;
  /** Whole KES from 0 to 10,000,000, or null. */
  expected_salary: number | null;
  availability: Availability;
  skills: Skill[];
  experience: Experience[];
  education: Education[];
};

/** The confirmed CV. `uploaded_at` is an ISO 8601 time in UTC. */
export type Cv = { filename: string; size: number; uploaded_at: string };

/**
 * What the server sends back. `completeness` and `cv` are read only: saving the profile never
 * sends them, and the CV is changed only through the CV calls.
 */
/**
 * The profile photo. `url` is a short-lived signed link to the stored image (live: an R2 GET link),
 * so it may stop working while the page is open; the avatar then falls back to initials.
 */
export type ProfilePhoto = { url: string; uploaded_at: string };

/**
 * `photo` is optional because the backend does not send it yet (see the photo calls in client.ts).
 * Missing and null both mean "no photo".
 */
export type SeekerProfile = SeekerProfileInput & { completeness: number; cv: Cv | null; photo?: ProfilePhoto | null };

export const PHOTO_TYPES = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" } as const;
/** The chosen file may be up to 5 MB. What is uploaded is the cropped 512 x 512 JPEG, far smaller. */
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export type PhotoUploadRequest = { content_type: string; size: number };

export const CV_TYPES = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
} as const;
/** 5 MB, as the contract says. */
export const CV_MAX_BYTES = 5 * 1024 * 1024;

export type CvUploadRequest = { filename: string; content_type: string; size: number };
/** Where and how to send the file. Used once; never stored or logged. */
export type CvUploadTicket = {
  upload_url: string;
  method: "PUT";
  headers: Record<string, string>;
  expires_in: number;
};
export type CvDownload = { download_url: string; expires_in: number };

export const PROFILE_LIMITS = { skills: 30, experience: 20, education: 10 } as const;

/** Text and number limits from the API contract. */
export const FIELD_LIMITS = {
  headline: 200,
  summary: 5000,
  location: 100,
  salaryMax: 10_000_000,
  skillName: 80,
  yearsMax: 60,
  company: 200,
  title: 200,
  description: 2000,
  school: 200,
  qualification: 200,
} as const;

/**
 * The employer's company profile: six strings, all "" for a new employer. PUT replaces the whole
 * thing. It has no completeness number: the app counts the filled fields itself.
 */
export type CompanyProfile = {
  company_name: string;
  industry: string;
  size: string;
  location: string;
  website: string;
  description: string;
};

/** Text limits for the company profile, from the API contract. */
export const COMPANY_LIMITS = {
  company_name: 200,
  industry: 100,
  size: 50,
  location: 100,
  website: 300,
  description: 5000,
} as const;

/** An employer's place in the approval queue. */
export type Decision = "pending" | "approved" | "rejected";

/**
 * One employer account in the admin approval queue (GET /admin/approvals). `company` has the same six
 * strings as the company profile, blank when the employer has not filled it in. `reason` is the admin's
 * note from the latest decision.
 */
export type Approval = {
  user_id: string;
  full_name: string;
  email: string;
  phone: string;
  status: Decision;
  company: CompanyProfile;
  created_at: string;
  decided_at: string | null;
  reason: string | null;
};

export type ApprovalPage = { items: Approval[]; next_cursor: string | null };

/** A reject needs a reason of 1 to 500 characters; an approve may carry a note of up to 500. */
export const REASON_MAX = 500;


/**
 * ASSUMED, not in the contract yet: GET /admin/users?role=seeker returns this shape, paged like the
 * approvals. Only the mock serves it today. The live app does not call it.
 */
export type AdminUser = { id: string; full_name: string; role: "seeker" | "employer"; created_at: string };
export type AdminUserPage = { items: AdminUser[]; next_cursor: string | null };

/** GET /superadmin/admins: an admin account as a superadmin sees it. */
export type AdminAccount = {
  id: string;
  email: string;
  full_name: string;
  phone: string;
  is_active: boolean;
  created_at: string;
};

/** GET /admin/stats: totals counted by the backend (admins and superadmins may read it). */
export type AdminStats = {
  employers_pending: number;
  employers_approved: number;
  employers_rejected: number;
  seekers: number;
  unlocks: number;
  payments_needing_review: number;
};

/** One row of GET /superadmin/audit-log. No meta: it can hold free text. */
export type AuditEntry = {
  id: number;
  action: string;
  actor_id: string | null;
  actor_email: string | null;
  target_type: string | null;
  target_id: string | null;
  target_email: string | null;
  created_at: string;
};
export type AuditPage = { items: AuditEntry[]; next_cursor: string | null };

/**
 * ASSUMED, not in the backend yet: GET /superadmin/stats/signups?days=30|90|365 returns new accounts per UTC
 * day for the last `days` days, oldest first, every day included (zeros too). Only the mock serves it; the
 * live app never calls it and shows an empty state.
 */
export type SignupDay = { day: string; seekers: number; employers: number };

/** POST /superadmin/admins. There is no role field: the server always makes an admin. Phone is 254 plus 9 digits. */
export type AdminAccountInput = { full_name: string; email: string; phone: string; password: string };

/** A count worked out by reading pages. `capped` means there were more pages than we read. */
export type Counted = { count: number; capped: boolean };

/* ---------- Find talent and unlock (contract: Search, Candidates, Payments) ---------- */

/** One skill a candidate has, with years. */
export type CandidateSkill = { name: string; years: number };

/**
 * How well a candidate fits. `score` is a whole number out of 100. The other numbers are the points
 * each part gave (one decimal), and add up to the score. `matched_skills` are the skills asked for that
 * the candidate has.
 */
export type Match = {
  score: number;
  skills: number;
  experience: number;
  location: number;
  salary: number;
  quality: number;
  matched_skills: string[];
};

/** A row of search results. There is no name, email or phone in it: the API has none. */
export type SearchResult = {
  candidate_id: string;
  headline: string;
  location: string;
  years_experience: number;
  availability: Availability;
  expected_salary: number | null;
  completeness: number;
  skills: CandidateSkill[];
  match: Match;
};

export type SearchPage = { items: SearchResult[]; next_cursor: string | null };

/** What we can send to GET /search/candidates. Every part is optional. */
export type SearchParams = {
  /** One of the employer's own published jobs. The API then matches against it (skills, years, place, pay). */
  job_id?: string;
  skills?: string[];
  location?: string;
  availability?: Availability;
  min_experience_years?: number;
  max_salary?: number;
};

export const SEARCH_LIMITS = { skills: 20, location: 100, years: 60, pageSize: 20 } as const;

/**
 * A candidate before unlocking. By contract it has no name, email, phone or any contact field, and the
 * app reads only these fields, so even if one ever arrived it would not be shown.
 */
export type Candidate = {
  candidate_id: string;
  headline: string;
  summary: string;
  location: string;
  expected_salary: number | null;
  availability: Availability;
  years_experience: number;
  completeness: number;
  skills: CandidateSkill[];
  experience: { company: string; title: string; start: string; end: string | null; description: string }[];
  education: { school: string; qualification: string; start: string | null; end: string | null }[];
  has_cv: boolean;
  unlocked: boolean;
};

/** Only readable after an unlock: otherwise the API answers 403 not_unlocked. */
export type CandidateContact = { email: string; phone: string };

export type UnlockPrice = { amount_kes: number };

export type PaymentState = "pending" | "succeeded" | "failed" | "expired" | "needs_review";
export type FailureCode = "user_cancelled" | "insufficient_funds" | "timeout" | "failed" | "provider_error";

/** The answer to POST /payments/stk: 201 for a new payment, 200 when one is already running. */
export type StkStarted = { payment_id: string; status: "pending"; amount_kes: number; expires_at: string };
export type PaymentStatus = {
  payment_id: string;
  status: PaymentState;
  failure_code: FailureCode | null;
  /** True once the contact can be read. */
  unlocked: boolean;
  expires_at: string;
};

/* ---------- The seeker's AI CV helper (contract: AI helper) ---------- */

/** `consented` covers the CV features. `summaries_consented` is the newer wording (employer summaries). */
export type AiConsent = {
  consented: boolean;
  summaries_consented: boolean;
  consented_at: string | null;
  version: string | null;
  current_version: string;
  /** The wording to show next to the button. Shown as it comes. */
  text: string;
  /** False while the helper is switched off or the month's budget is used up. */
  available: boolean;
};

export type AiUsage = { used_this_month: number; limit_per_month: number; remaining: number };

export type SuggestionArea = "summary" | "experience" | "education" | "skills" | "language" | "layout" | "overall";
export type SuggestionPriority = "high" | "medium" | "low";
export type CvSuggestion = { area: SuggestionArea; problem: string; suggested_fix: string; priority: SuggestionPriority };
export type CvReview = { suggestions: CvSuggestion[]; usage: AiUsage };

/** A rewritten or newly written CV. `dates` is free text. `[add detail]` marks what the AI was not told. */
export type AiCv = {
  name: string;
  contact: { email: string | null; phone: string | null };
  summary: string;
  experience: { title: string; company: string; dates: string; bullets: string[] }[];
  education: { qualification: string; school: string; dates: string }[];
  skills: string[];
  usage: AiUsage;
};

export const AI_PLACEHOLDER = "[add detail]";

export type CreateCvInput = { name: string; history: string; education?: string; skills: string[] };
export const CREATE_CV_LIMITS = { name: 100, history: 6000, education: 3000, skills: 40, skill: 80 } as const;

/* ---------- Employer jobs and the AI job draft (contract: Employer jobs, POST /ai/jobs/draft) ---------- */

/** The API says `open`; the screens say "Published". */
export type JobStatus = "draft" | "open" | "closed";

export type JobSkill = { name: string; min_years: number };

/** What the create and replace calls take. Unknown fields (`status`, `employer_id`) are refused. */
export type JobInput = {
  title: string;
  description?: string;
  location?: string;
  min_experience_years?: number;
  /** Whole KES from 0 to 10,000,000, or null. */
  salary_max?: number | null;
  skills?: JobSkill[];
};

export type Job = {
  id: string;
  title: string;
  description: string;
  location: string;
  min_experience_years: number;
  salary_max: number | null;
  status: JobStatus;
  skills: JobSkill[];
  applicant_count: number;
  created_at: string;
  updated_at: string;
};

/** A row of the list: no description, skills or updated_at. */
export type JobSummary = Omit<Job, "description" | "skills" | "updated_at">;
export type JobPage = { items: JobSummary[]; next_cursor: string | null };

export const JOB_LIMITS = { title: 200, description: 5000, location: 100, years: 60, salary: 10_000_000, skills: 20, skillName: 80 } as const;

/** The notes the employer types for the AI. Unknown fields are refused. */
export type JobDraftInput = { role: string; location?: string; duties: string; must_haves?: string; pay?: string };
export const JOB_DRAFT_LIMITS = { role: 200, location: 100, duties: 2500, must_haves: 1500, pay: 200 } as const;

/** The AI's draft: the job fields, plus which of title, description and location still need filling in. Not saved. */
export type AiJobDraft = {
  title: string;
  description: string;
  location: string;
  min_experience_years: number;
  salary_max: number | null;
  skills: JobSkill[];
  placeholders: ("title" | "description" | "location")[];
  usage: AiUsage;
};

/* ---------- Seeker: browse jobs and apply (contract: Public job board, POST /jobs/{id}/apply, GET /seekers/me/applications) ---------- */

/** A job as the public board shows it: no status, no applicant count, no employer contact. */
export type PublicJob = {
  id: string;
  title: string;
  location: string;
  salary_max: number | null;
  min_experience_years: number;
  skills: JobSkill[];
  created_at: string;
  /** From the employer's profile. Empty when they have not filled it in. */
  company_name: string;
};
/** `GET /jobs/{id}`: the same plus the description. */
export type PublicJobDetail = PublicJob & { description: string };
export type PublicJobPage = { items: PublicJob[]; next_cursor: string | null };

/** The filters `GET /jobs` allows. All optional and combined with AND. */
export type JobBrowseParams = { q?: string; location?: string; skill?: string };
export const JOB_BROWSE_LIMITS = { q: 100, location: 100, skill: 80, pageSize: 20 } as const;

export type ApplicationStatus = "submitted" | "reviewed" | "rejected";
export type Application = { id: string; job_id: string; status: ApplicationStatus; created_at: string };
/** A row of `GET /seekers/me/applications`. A job closed since then still shows, with `job_status: "closed"`. */
export type MyApplication = Application & { job_title: string; company_name: string; job_status: JobStatus };
export type MyApplicationPage = { items: MyApplication[]; next_cursor: string | null };

/* ---------- Employer: applicants and the AI match summary (contract: GET /employers/me/jobs/{id}/applications, POST /ai/candidates/{id}/summary) ---------- */

/**
 * One person who applied. The API gives no name, email, phone or CV link, and no match score: the
 * headline is the nearest thing to a name. The status can only be read; no route changes it.
 */
export type Applicant = {
  id: string;
  status: ApplicationStatus;
  created_at: string;
  candidate: {
    seeker_id: string;
    headline: string;
    location: string;
    years_experience: number;
    skills: CandidateSkill[];
    completeness: number;
  };
};
export type ApplicantPage = { items: Applicant[]; next_cursor: string | null };

/** What the AI wrote. Plain text; the server rejects any with contact details, scores or advice. */
export type AiMatchSummary = { text: string; strongest_points: string[]; gaps: string[] };

/**
 * `POST /ai/candidates/{id}/summary`. `why` is always there and is made without AI. The AI part is only
 * there when `ai_summary_available` is true. It never changes the match score or the order of results.
 */
export type MatchExplanation = {
  candidate_id: string;
  job_id: string;
  why: { strengths: string[]; gaps: string[] };
  ai_summary_available: boolean;
  unavailable_reason: null | "candidate_has_not_agreed" | "not_available";
  summary: AiMatchSummary | null;
  /** True when this is an earlier answer served again: quick, and it used none of the allowance. */
  cached: boolean;
  usage: AiUsage | null;
};

/* ---------- Admin: payments and the AI employer summary (contract: GET /admin/payments, POST /admin/ai/employers/{id}/summary) ---------- */

/** Why a payment is held for a person. */
export type ReviewReason = "amount_mismatch" | "missing_receipt" | "invalid_receipt" | "receipt_reused";

/**
 * One payment as the admin console gets it. The phone is masked by the API (nine asterisks and the
 * last three digits). `status` is the API's word: the filter says `paid`, and the employer's own
 * route says `succeeded`, so the screen accepts either and says "Paid".
 */
export type AdminPayment = {
  id: string;
  employer_id: string;
  employer_name: string;
  target_type: "unlock" | "course";
  target_id: string;
  amount_kes: number;
  phone: string;
  status: string;
  mpesa_receipt: string | null;
  failure_reason: string | null;
  review_reason: ReviewReason | null;
  reported_amount_kes: number | null;
  reported_receipt: string | null;
  created_at: string;
  expires_at: string;
  paid_at: string | null;
  last_queried_at: string | null;
  /** Sent by the backend; optional here because the older screens and the mock do not use them. */
  phone_flag?: "missing" | "masked" | "hashed" | "different" | null;
  reported_phone?: string | null;
  resolution?: "confirmed" | "rejected" | null;
  resolution_note?: string | null;
  resolved_by_name?: string | null;
  resolved_at?: string | null;
  money_may_need_returning?: boolean;
};
export type AdminPaymentPage = { items: AdminPayment[]; next_cursor: string | null; needs_review_count: number };
export const ADMIN_PAYMENT_FILTERS = ["pending", "paid", "failed", "expired", "needs_review"] as const;
export type AdminPaymentFilter = (typeof ADMIN_PAYMENT_FILTERS)[number];

export type SummaryFlagKind =
  | "personal_email_domain"
  | "incomplete_profile"
  | "no_company_description"
  | "vague_description"
  | "no_website"
  | "website_mismatch"
  | "unclear_business"
  | "inconsistent_details"
  | "other";
/** `rule` flags are checks the server ran; `ai` flags are the model's own. */
export type SummaryFlag = { kind: SummaryFlagKind; source: "rule" | "ai"; message: string };

/** Advisory only. It never approves, rejects or changes anything. */
export type EmployerSummary = {
  employer_id: string;
  company_name: string;
  summary: string;
  flags: SummaryFlag[];
  advisory: true;
  usage: AiUsage;
};

/** Announcements: admins and superadmins write them, every job seeker reads them. See docs/api-contract.md. */
export const ANNOUNCEMENT_LIMITS = { title: 120, body: 2000 } as const;
export type AnnouncementInput = { title: string; body: string };
/** What staff see. `read_count` is how many job seekers have opened it. */
export type Announcement = {
  id: string;
  title: string;
  body: string;
  author_id: string;
  author_name: string;
  created_at: string;
  read_count: number;
};
export type AnnouncementPage = { items: Announcement[]; next_cursor: string | null };
/** What a job seeker sees: no author. */
export type SeekerAnnouncement = { id: string; title: string; body: string; created_at: string; read: boolean };
/** `unread_count` covers every announcement, not just this page. */
export type SeekerAnnouncementPage = { items: SeekerAnnouncement[]; next_cursor: string | null; unread_count: number };

/** Staff chat: the superadmin writes to one admin (direct) or to every admin (all_admins). See docs/api-contract.md. */
export const CHAT_MESSAGE_MAX = 2000;
export type ChatThreadKind = "direct" | "all_admins";
/** `id` is null for an admin the superadmin has not written to yet: send through the direct route to start it. */
export type ChatThread = {
  id: string | null;
  kind: ChatThreadKind;
  admin_id: string | null;
  admin_name: string | null;
  last_message_preview: string | null;
  last_message_at: string | null;
  unread_count: number;
};
export type ChatThreadList = { items: ChatThread[] };
export type ChatMessage = { id: string; thread_id: string; sender_id: string; sender_name: string; body: string; created_at: string };
/** Newest first. */
export type ChatMessagePage = { items: ChatMessage[]; next_cursor: string | null };
