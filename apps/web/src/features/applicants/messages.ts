import { ApiError } from "@/lib/api";
import { waitInWords } from "@/features/cvhelper/messages";

/** A sentence for a failed read of the applicants: busy, or just failed. */
export function describeApplicantsError(error: unknown): string {
  if (error instanceof ApiError && error.status === 429) {
    return error.retryAfter ? `Too many requests. Please wait ${waitInWords(error.retryAfter)} and try again.` : "Too many requests. Please wait a moment and try again.";
  }
  if (error instanceof ApiError && error.status === 403) return error.message;
  return "Check your connection, then try again.";
}
