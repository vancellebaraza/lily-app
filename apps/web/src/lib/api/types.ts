export type Role = "seeker" | "employer" | "admin";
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
export type SeekerProfile = SeekerProfileInput & { completeness: number; cv: Cv | null };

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

/** What the admin screens need from GET /admin/payments to count unlocks. The API sends more fields. */
export type AdminPayment = { id: string; target_type: "unlock" | "course"; status: string };
export type AdminPaymentPage = { items: AdminPayment[]; next_cursor: string | null };

/**
 * ASSUMED, not in the contract yet: GET /admin/users?role=seeker returns this shape, paged like the
 * approvals. Only the mock serves it today. The live app does not call it.
 */
export type AdminUser = { id: string; full_name: string; role: "seeker" | "employer"; created_at: string };
export type AdminUserPage = { items: AdminUser[]; next_cursor: string | null };

/** A count worked out by reading pages. `capped` means there were more pages than we read. */
export type Counted = { count: number; capped: boolean };
