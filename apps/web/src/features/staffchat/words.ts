import { ApiError } from "@/lib/api";
import type { ChatThread, Role } from "@/lib/api";
import { waitWords } from "@/features/announcements/words";

const ZONE = "Africa/Nairobi";
const dayKeyFormat = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
const clockFormat = new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, hour: "2-digit", minute: "2-digit", hour12: false });
const shortDate = new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, day: "numeric", month: "short" });
const longDate = new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, weekday: "long", day: "numeric", month: "long", year: "numeric" });

/** "2026-12-03", in Nairobi time: messages are grouped by this. */
export function dayKey(iso: string): string {
  return dayKeyFormat.format(new Date(iso));
}

/** "14:05". */
export function clock(iso: string): string {
  return clockFormat.format(new Date(iso));
}

/** The heading above a day's messages: "Today", "Yesterday" or "Tuesday, 1 December 2026". */
export function dayLabel(iso: string, now = Date.now()): string {
  const key = dayKey(iso);
  if (key === dayKey(new Date(now).toISOString())) return "Today";
  if (key === dayKey(new Date(now - 86_400_000).toISOString())) return "Yesterday";
  return longDate.format(new Date(iso));
}

/** The time in the thread list: "14:05" today, otherwise "3 Dec". */
export function listTime(iso: string, now = Date.now()): string {
  return dayKey(iso) === dayKey(new Date(now).toISOString()) ? clock(iso) : shortDate.format(new Date(iso));
}

/** What a thread is called. An admin's own direct thread is their conversation with the superadmin. */
export function threadName(thread: ChatThread, viewer: Role): string {
  if (thread.kind === "all_admins") return "All admins";
  if (viewer === "admin") return "Superadmin";
  return thread.admin_name ?? "Admin";
}

/** A stable key for a thread, even before it has an id. */
export function threadKey(thread: ChatThread): string {
  return thread.kind === "all_admins" ? "all" : `admin:${thread.admin_id}`;
}

/** What went wrong when sending, in plain words. */
export function sendErrorWords(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 429) return `You are sending messages too quickly. You can send again ${waitWords(error.retryAfter)}.`;
    if (error.status === 422) return error.fields.body ? `Check the message: ${error.fields.body}` : "Check the message and try again.";
    if (error.status === 403) return "You can’t post in this conversation.";
    if (error.status === 404) return "This conversation is no longer available.";
    if (error.status === 0 || error.code === "network_error") return "We couldn’t reach Apptitude. Check your connection and try again.";
  }
  return "We couldn’t send it. Please try again.";
}
