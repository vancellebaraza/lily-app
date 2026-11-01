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
