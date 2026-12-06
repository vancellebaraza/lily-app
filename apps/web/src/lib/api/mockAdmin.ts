import type { AdminPayment, CompanyProfile, EmployerSummary, SummaryFlag } from "./types";

/**
 * Pieces of the pretend admin console: a few payments (including one held for review) and the pretend
 * "Summarise this employer". The routes themselves are in mock.ts.
 */

const row = (n: number, over: Partial<AdminPayment> & Pick<AdminPayment, "status" | "created_at" | "employer_name" | "phone">): AdminPayment => ({
  id: `pay-${n}`,
  employer_id: `00000000-0000-4000-8600-${String(n).padStart(12, "0")}`,
  target_type: "unlock",
  target_id: `00000000-0000-4000-8000-${String(100 + n).padStart(12, "0")}`,
  amount_kes: 500,
  mpesa_receipt: null,
  failure_reason: null,
  review_reason: null,
  reported_amount_kes: null,
  reported_receipt: null,
  expires_at: over.created_at,
  paid_at: null,
  last_queried_at: null,
  ...over,
});

/** Made-up payments from made-up employers, so a first look has every state. Read only. */
export const SEED_ADMIN_PAYMENTS: readonly AdminPayment[] = [
  row(1, { status: "paid", employer_name: "Kijani Fresh Grocers", phone: "*********123", created_at: "2026-10-21T09:10:00.000Z", paid_at: "2026-10-21T09:10:40.000Z", mpesa_receipt: "SJL1A2B3C4" }),
  row(2, { status: "paid", employer_name: "Nairobi Data Works", phone: "*********456", created_at: "2026-10-24T14:02:00.000Z", paid_at: "2026-10-24T14:02:35.000Z", mpesa_receipt: "SJO5D6E7F8" }),
  row(3, { status: "paid", employer_name: "Pwani Couriers", phone: "*********789", created_at: "2026-10-30T11:45:00.000Z", paid_at: "2026-10-30T11:46:10.000Z", mpesa_receipt: "SJU9G0H1J2" }),
  row(4, { status: "failed", employer_name: "Rift Solar", phone: "*********204", created_at: "2026-11-02T08:20:00.000Z", failure_reason: "insufficient_funds" }),
  row(5, { status: "paid", employer_name: "Nairobi Data Works", phone: "*********456", target_type: "course", created_at: "2026-11-03T16:30:00.000Z", paid_at: "2026-11-03T16:30:50.000Z", mpesa_receipt: "SK3K4L5M6N", amount_kes: 1500 }),
  row(6, {
    status: "needs_review",
    employer_name: "Kijani Fresh Grocers",
    phone: "*********309",
    created_at: "2026-11-05T10:05:00.000Z",
    review_reason: "receipt_reused",
    reported_amount_kes: 500,
    reported_receipt: "SJL1A2B3C4",
    last_queried_at: "2026-11-05T10:06:00.000Z",
  }),
  row(7, { status: "expired", employer_name: "Rift Solar", phone: "*********777", created_at: "2026-11-06T07:40:00.000Z", expires_at: "2026-11-06T07:42:00.000Z" }),
];

/** Nine asterisks and the last three digits, as the API sends it. */
export const maskPhone = (phone: string) => `*********${phone.slice(-3)}`;

const PERSONAL = new Set(["gmail.com", "googlemail.com", "yahoo.com", "yahoo.co.uk", "outlook.com", "hotmail.com", "live.com", "icloud.com", "aol.com", "proton.me", "protonmail.com"]);
const words = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);

/** The server's own checks. Nothing here reads the email address itself beyond its domain. */
export function ruleFlags(email: string, company: CompanyProfile): SummaryFlag[] {
  const flags: SummaryFlag[] = [];
  const domain = email.split("@")[1]?.toLowerCase() ?? "";
  if (PERSONAL.has(domain)) flags.push({ kind: "personal_email_domain", source: "rule", message: "The contact email is on a personal email service, not a company domain." });
  if (!company.company_name.trim()) flags.push({ kind: "incomplete_profile", source: "rule", message: "The profile has no company name." });
  const description = company.description.trim();
  if (!description) flags.push({ kind: "no_company_description", source: "rule", message: "The company has not written a description." });
  else if (description.split(/\s+/).length < 15) flags.push({ kind: "vague_description", source: "rule", message: "The description is under 15 words, so it says little about the business." });
  const website = company.website.trim();
  if (!website) flags.push({ kind: "no_website", source: "rule", message: "No website was given." });
  else if (company.company_name.trim()) {
    let host = "";
    try {
      host = new URL(website).hostname.replace(/^www\./, "");
    } catch {
      host = website;
    }
    const name = words(company.company_name);
    if (name.length > 0 && !name.some((w) => host.toLowerCase().includes(w))) {
      flags.push({ kind: "website_mismatch", source: "rule", message: "The website name shares nothing with the company name." });
    }
  }
  return flags;
}

/** A short, believable summary and the flags. Advisory: it never says to approve, reject, trust or distrust. */
export function buildEmployerSummary(employerId: string, email: string, company: CompanyProfile): Omit<EmployerSummary, "usage"> {
  const flags = ruleFlags(email, company);
  if (company.description.trim() && !company.industry.trim() && !flags.some((f) => f.kind === "incomplete_profile")) {
    flags.push({ kind: "unclear_business", source: "ai", message: "The description does not say which industry the company works in." });
  }
  const name = company.company_name.trim() || "This employer";
  const where = company.location.trim() ? ` in ${company.location.trim()}` : "";
  const sector = company.industry.trim() ? ` in ${company.industry.trim().toLowerCase()}` : "";
  const size = company.size.trim() ? ` with a team of ${company.size.trim()}` : "";
  const about = company.description.trim() ? ` Their own description: ${company.description.trim().slice(0, 160)}${company.description.trim().length > 160 ? "…" : ""}` : " They have not described the business.";
  const checks = flags.length === 0 ? "None of the profile checks raised a flag." : `${flags.length} ${flags.length === 1 ? "check raised a flag" : "checks raised flags"}; they are listed below.`;
  return {
    employer_id: employerId,
    company_name: company.company_name,
    summary: `${company.company_name.trim() ? `${name} is an employer${sector}${where}${size}.` : "The profile has no company name."}${about} ${checks}`.slice(0, 600),
    flags,
    advisory: true,
  };
}
