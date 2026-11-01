import type { User } from "@/lib/api/types";

export const LOGIN_PATH = "/login";
export const PENDING_PATH = "/pending-approval";

export const roleLabels: Record<User["role"], string> = {
  seeker: "Job seeker",
  employer: "Employer",
  admin: "Admin",
};

/** Where a signed-in person belongs. Employers wait on the pending screen until approved. */
export function homeFor(user: User): string {
  if (user.role === "admin") return "/admin";
  if (user.role === "seeker") return "/seeker";
  return user.approval_status === "approved" ? "/employer" : PENDING_PATH;
}
