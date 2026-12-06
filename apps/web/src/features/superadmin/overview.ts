import type { AdminPayment, AuditEntry, SignupDay } from "@/lib/api";

export type Period = 30 | 90 | 365;
export const PERIODS: { value: Period; label: string; words: string }[] = [
  { value: 30, label: "30 days", words: "the last 30 days" },
  { value: 90, label: "90 days", words: "the last 90 days" },
  { value: 365, label: "Year", words: "the last year" },
];
export const periodWords = (p: Period) => PERIODS.find((x) => x.value === p)?.words ?? "";

/** Nairobi time decides morning, afternoon or evening. */
export function greetingFor(now: Date): "Good morning" | "Good afternoon" | "Good evening" {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: "Africa/Nairobi" }).format(now));
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

export function firstNameOf(fullName: string | null | undefined): string | null {
  const first = fullName?.trim().split(/\s+/)[0];
  return first ? first.charAt(0).toUpperCase() + first.slice(1) : null;
}

/**
 * Whole percent of `part` in `whole`, never dividing by zero. A non-zero part never reads 0% and a part short
 * of the whole never reads 100%, so "almost all" and "none" stay different.
 */
export function percentOf(part: number, whole: number): number {
  if (whole <= 0 || part <= 0) return 0;
  const r = Math.round((Math.min(part, whole) / whole) * 100);
  return part < whole ? Math.min(99, Math.max(1, r)) : 100;
}

export type BarRow = { key: string; label: string; count: number; share: number; percent: number; tone?: "gold" };

/** Rows for a wide bar card: each bar is its share of the total of all rows. */
export function shareRows(rows: { key: string; label: string; count: number; tone?: "gold" }[]): BarRow[] {
  const total = rows.reduce((n, r) => n + r.count, 0);
  return rows.map((r) => ({ ...r, share: total > 0 ? r.count / total : 0, percent: percentOf(r.count, total) }));
}

export const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-KE")} ${n === 1 ? one : many}`;

/** "4 of 6 employers are waiting for approval." */
export function employersSentence(pending: number, approved: number, rejected: number): string {
  const total = pending + approved + rejected;
  if (total === 0) return "No employers have signed up yet.";
  if (pending === 0) return `No employer is waiting for approval. ${plural(approved, "employer is", "employers are")} approved.`;
  return `${pending.toLocaleString("en-KE")} of ${plural(total, "employer", "employers")} ${pending === 1 ? "is" : "are"} waiting for approval.`;
}

const DAY = 86_400_000;
/** Payments started within the last `days` days. */
export function paymentsInPeriod(payments: AdminPayment[], days: Period, now = Date.now()): AdminPayment[] {
  const from = now - days * DAY;
  return payments.filter((p) => Date.parse(p.created_at) >= from);
}

export const PAYMENT_STATUS: { key: string; label: string }[] = [
  { key: "paid", label: "Paid" },
  { key: "pending", label: "Waiting for M-Pesa" },
  { key: "needs_review", label: "Held for review" },
  { key: "failed", label: "Failed" },
  { key: "expired", label: "Expired" },
];

export function paymentsSentence(rows: BarRow[], days: Period): string {
  const total = rows.reduce((n, r) => n + r.count, 0);
  if (total === 0) return `No payments were started in ${periodWords(days)}.`;
  const paid = rows.find((r) => r.key === "paid")?.count ?? 0;
  return `${paid.toLocaleString("en-KE")} of ${plural(total, "payment", "payments")} started in ${periodWords(days)} ${paid === 1 ? "was" : "were"} paid (${percentOf(paid, total)}%).`;
}

export type SignupScope = "all" | "seekers" | "employers";
export const countFor = (d: SignupDay, scope: SignupScope) => (scope === "seekers" ? d.seekers : scope === "employers" ? d.employers : d.seekers + d.employers);

/** Fewer than 3 days with a sign-up cannot show a trend: the card says so instead. */
export const MIN_CHART_DAYS = 3;
export function chartable(days: SignupDay[], scope: SignupScope): boolean {
  return days.filter((d) => countFor(d, scope) > 0).length >= MIN_CHART_DAYS;
}

export type SignupBar = { from: string; to: string; count: number };
/** Groups consecutive days so a year still reads as at most `maxBars` bars. Counts are summed, never averaged. */
export function bucketDays(days: SignupDay[], scope: SignupScope, maxBars = 52): SignupBar[] {
  const size = Math.max(1, Math.ceil(days.length / maxBars));
  const out: SignupBar[] = [];
  for (let i = 0; i < days.length; i += size) {
    const chunk = days.slice(i, i + size);
    out.push({ from: chunk[0].day, to: chunk[chunk.length - 1].day, count: chunk.reduce((n, d) => n + countFor(d, scope), 0) });
  }
  return out;
}

export function signupsSentence(seekers: number, employers: number, days: Period): string {
  const total = seekers + employers;
  if (total === 0) return `Nobody signed up in ${periodWords(days)}.`;
  return `${plural(total, "new account", "new accounts")} in ${periodWords(days)}: ${plural(seekers, "job seeker", "job seekers")} and ${plural(employers, "employer", "employers")}.`;
}

const VERB: Record<string, string> = {
  "admin.create": "added an admin",
  "admin.disable": "disabled an admin",
  "admin.enable": "enabled an admin",
  "admin.remove": "removed an admin",
  "approval.approve": "approved an employer",
  "approval.reject": "rejected an employer",
  "superadmin.create": "created a superadmin",
};

/** "admin@lily.test approved an employer (employer@lily.test)". Unknown actions read "changed an account". */
export function auditSentence(entry: AuditEntry): string {
  const who = entry.actor_email ?? "Someone";
  const what = VERB[entry.action] ?? (entry.target_type ? `changed ${entry.target_type === "user" ? "an account" : `a ${entry.target_type.replace(/_/g, " ")}`}` : "made a change");
  return `${who} ${what}${entry.target_email ? ` (${entry.target_email})` : ""}`;
}

/** The report links carry the period and scope in the address; anything unknown falls back to the default. */
export function parsePeriod(value: string | undefined): Period {
  const n = Number(value);
  return PERIODS.some((p) => p.value === n) ? (n as Period) : 30;
}
export function parseScope(value: string | undefined): SignupScope {
  return value === "seekers" || value === "employers" ? value : "all";
}
