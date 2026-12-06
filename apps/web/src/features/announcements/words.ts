import { ApiError } from "@/lib/api";
import { ANNOUNCEMENT_LIMITS } from "@/lib/api/types";

/** "in about 3 hours", from the seconds in Retry-After. Always rounds up, so it never promises too early. */
export function waitWords(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return "later today";
  if (seconds < 60) return "in under a minute";
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `in about ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  const hours = Math.ceil(seconds / 3600);
  return `in about ${hours} ${hours === 1 ? "hour" : "hours"}`;
}

/** What went wrong when sending, in plain words. */
export function sendErrorWords(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 429) {
      return `You have sent the most announcements allowed for one day. You can send another ${waitWords(error.retryAfter)}.`;
    }
    if (error.status === 422) {
      const fields = error.fields;
      if (fields.title) return `Check the title: ${fields.title}`;
      if (fields.body) return `Check the message: ${fields.body}`;
      return "Something in the form is not right. Check the title and the message.";
    }
    if (error.status === 403) return "Your account cannot send announcements.";
    if (error.status === 0 || error.code === "network_error") return "We couldn’t reach Apptitude. Check your connection and try again.";
  }
  return "We couldn’t send it. Please try again.";
}

/** "3 Dec 2026, 14:05", in Nairobi time. */
export function formatWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Africa/Nairobi",
  }).format(date);
}

export function readByWords(count: number): string {
  return `Read by ${count.toLocaleString("en-US")} ${count === 1 ? "job seeker" : "job seekers"}`;
}

export const LIMITS = ANNOUNCEMENT_LIMITS;
