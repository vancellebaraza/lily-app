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

export type Skill = { name: string; years: number };
export type Experience = {
  company: string;
  title: string;
  start: string;
  end: string | null;
  description: string;
};
export type Education = { school: string; qualification: string; start: string; end: string | null };

export type SeekerProfileInput = {
  headline: string;
  summary: string;
  location: string;
  /** Whole KES. Left out when the person did not give one. */
  expected_salary?: number | null;
  availability: Availability;
  skills: Skill[];
  experience: Experience[];
  education: Education[];
};

/** What the server sends back. `completeness` is worked out by the server and is read only. */
export type SeekerProfile = SeekerProfileInput & { completeness: number };

export const PROFILE_LIMITS = { skills: 30, experience: 20, education: 10 } as const;
