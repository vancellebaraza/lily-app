import type { AuditEntry, AuditPage } from "@/lib/api";

/** The page size the audit log asks for and shows. */
export const AUDIT_PAGE_SIZE = 50;

export type ActionTone = "brand" | "ok" | "danger" | "gold" | "neutral";

/** Every action the backend writes today, with the words and the pill colour for each. */
export const AUDIT_ACTIONS: { value: string; label: string; verb: string; tone: ActionTone }[] = [
  { value: "approval.approve", label: "Employer approved", verb: "approved the employer", tone: "ok" },
  { value: "approval.reject", label: "Employer rejected", verb: "rejected the employer", tone: "danger" },
  { value: "payment.confirm", label: "Held payment confirmed", verb: "confirmed a held payment", tone: "ok" },
  { value: "payment.reject", label: "Held payment rejected", verb: "rejected a held payment", tone: "danger" },
  { value: "application.status", label: "Application status changed", verb: "changed the status of an application", tone: "neutral" },
  { value: "admin.create", label: "Admin added", verb: "added the admin", tone: "brand" },
  { value: "admin.disable", label: "Admin disabled", verb: "disabled the admin", tone: "gold" },
  { value: "admin.enable", label: "Admin enabled", verb: "enabled the admin", tone: "brand" },
  { value: "admin.remove", label: "Admin removed", verb: "removed the admin", tone: "danger" },
  { value: "announcement.create", label: "Announcement sent", verb: "sent an announcement", tone: "brand" },
  { value: "announcement.remove", label: "Announcement removed", verb: "removed an announcement", tone: "danger" },
];
const BY_ACTION = new Map(AUDIT_ACTIONS.map((a) => [a.value, a]));

export function actionInfo(action: string): { label: string; verb: string; tone: ActionTone } {
  return BY_ACTION.get(action) ?? { label: action, verb: "made a change", tone: "neutral" };
}

const NOUNS: Record<string, string> = { user: "an account", payment: "a payment", application: "an application", announcement: "an announcement" };

/** Who it was done to, in words: their email when the server gives it, otherwise the kind of thing. */
export function targetLabel(entry: AuditEntry): string {
  if (entry.target_email) return entry.target_email;
  if (!entry.target_type) return "—";
  const noun = NOUNS[entry.target_type] ?? `a ${entry.target_type.replace(/_/g, " ")}`;
  return entry.target_id ? `${noun.replace(/^an? /, (m) => m.charAt(0).toUpperCase() + m.slice(1))} (${entry.target_id.slice(-6)})` : noun;
}

/** The verb phrase alone, capitalised, for the table, where "who" and "done to" have their own columns. */
export function auditWhat(entry: AuditEntry): string {
  const { verb } = actionInfo(entry.action);
  return verb.charAt(0).toUpperCase() + verb.slice(1);
}

/** "admin@lily.test approved the employer employer@lily.test". */
export function auditSentence(entry: AuditEntry): string {
  const who = entry.actor_email ?? "Someone";
  const { verb } = actionInfo(entry.action);
  const whom = entry.target_email ? ` ${entry.target_email}` : "";
  return `${who} ${verb}${whom}`;
}

export type AuditFilters = { action: string; actor: string; from: string; to: string };
export const NO_FILTERS: AuditFilters = { action: "", actor: "", from: "", to: "" };

/** The local start of `from` and the end of `to`, as times. Empty means open on that side. */
export function dateBounds(from: string, to: string): { min: number; max: number } {
  return {
    min: from ? new Date(`${from}T00:00:00`).getTime() : Number.NEGATIVE_INFINITY,
    max: to ? new Date(`${to}T23:59:59.999`).getTime() : Number.POSITIVE_INFINITY,
  };
}

export type Person = { id: string; email: string; full_name?: string | null };
export type ActorMatch = { kind: "any" } | { kind: "one"; id: string; email: string } | { kind: "none" } | { kind: "many"; count: number };

/** Turns the "who did it" text into one person: an exact email first, then a single name or email match. */
export function resolveActor(text: string, people: Person[]): ActorMatch {
  const q = text.trim().toLowerCase();
  if (!q) return { kind: "any" };
  const exact = people.find((p) => p.email.toLowerCase() === q);
  if (exact) return { kind: "one", id: exact.id, email: exact.email };
  const hits = people.filter((p) => p.email.toLowerCase().includes(q) || (p.full_name ?? "").toLowerCase().includes(q));
  if (hits.length === 1) return { kind: "one", id: hits[0].id, email: hits[0].email };
  return hits.length === 0 ? { kind: "none" } : { kind: "many", count: hits.length };
}

export type FetchAudit = (params: { cursor: string | null; limit: number; action?: string; actor_id?: string }) => Promise<AuditPage>;

/**
 * One page of up to `want` entries that pass the date range, and the cursor for the page after it.
 *
 * The server filters by action and person but not by date, and its list is newest first. So this reads
 * on: it skips entries newer than `to`, and stops as soon as it meets one older than `from` (everything after
 * is older still). It never asks for more than it still needs, so the cursor it hands back continues exactly
 * after the last entry shown. `maxRequests` caps the reading; the cursor then lets the next page carry on.
 */
export async function loadAuditPage(
  fetchPage: FetchAudit,
  opts: { cursor: string | null; action?: string; actor_id?: string; from?: string; to?: string; want?: number; maxRequests?: number },
): Promise<{ items: AuditEntry[]; next: string | null }> {
  const want = opts.want ?? AUDIT_PAGE_SIZE;
  const { min, max } = dateBounds(opts.from ?? "", opts.to ?? "");
  const dated = Number.isFinite(min) || Number.isFinite(max);
  const items: AuditEntry[] = [];
  let cursor = opts.cursor;
  for (let n = 0; n < (opts.maxRequests ?? 12); n++) {
    const need = want - items.length;
    const page = await fetchPage({ cursor, limit: dated ? need : want, action: opts.action || undefined, actor_id: opts.actor_id || undefined });
    for (const entry of page.items) {
      const at = Date.parse(entry.created_at);
      if (at < min) return { items, next: null };
      if (at <= max) items.push(entry);
    }
    cursor = page.next_cursor;
    if (!cursor || items.length >= want) return { items, next: cursor };
  }
  return { items, next: cursor };
}

/** Every entry for the filters, newest first, up to `cap`: what the printed report lists. */
export async function loadAllAudit(
  fetchPage: FetchAudit,
  opts: { action?: string; actor_id?: string; from?: string; to?: string; cap?: number },
): Promise<{ items: AuditEntry[]; capped: boolean }> {
  const cap = opts.cap ?? 1000;
  const items: AuditEntry[] = [];
  let cursor: string | null = null;
  do {
    const page = await loadAuditPage(fetchPage, { ...opts, cursor, want: Math.min(100, cap - items.length), maxRequests: 30 });
    items.push(...page.items);
    cursor = page.next;
  } while (cursor && items.length < cap);
  return { items, capped: Boolean(cursor) };
}

/** The query string for a set of filters (also used for the report link). Empty filters are left out. */
export function filtersToQuery(f: AuditFilters): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) q.set(k, v);
  const s = q.toString();
  return s ? `?${s}` : "";
}
