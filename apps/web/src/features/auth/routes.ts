import type { User } from "@/lib/api/types";

export const LOGIN_PATH = "/login";
export const PENDING_PATH = "/pending-approval";
export const COMPANY_PATH = "/employer/company";

export const roleLabels: Record<User["role"], string> = {
  seeker: "Job seeker",
  employer: "Employer",
  admin: "Admin",
  superadmin: "Superadmin",
};

/** Where a signed-in person belongs. Employers wait on the pending screen until approved. */
export function homeFor(user: User): string {
  if (user.role === "superadmin") return "/superadmin";
  if (user.role === "admin") return "/admin";
  if (user.role === "seeker") return "/seeker";
  return user.approval_status === "approved" ? "/employer" : PENDING_PATH;
}

/**
 * Where an employer who opens `pathname` should be sent instead, or null to let them in. An approved
 * employer may open everything under /employer. A pending one may open only the company profile (the
 * backend lets any status edit its own company), and is otherwise sent to the waiting screen. A
 * rejected one always goes to the waiting screen, which tells them.
 */
export function employerRedirect(user: User, pathname: string): string | null {
  if (user.approval_status === "approved") return null;
  const onCompany = pathname === COMPANY_PATH || pathname.startsWith(`${COMPANY_PATH}/`);
  if (user.approval_status === "pending" && onCompany) return null;
  return PENDING_PATH;
}
