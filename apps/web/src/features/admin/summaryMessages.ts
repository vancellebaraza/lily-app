import { ApiError } from "@/lib/api";
import type { SummaryFlagKind } from "@/lib/api";
import { waitInWords } from "@/features/cvhelper/messages";

export type SummaryProblem = {
  kind: "limit" | "busy" | "off" | "retry" | "gone" | "other";
  title: string;
  text: string;
  /** True when pressing the same button again could work. */
  canRetry: boolean;
};

const NOT_COUNTED = "This did not use any of your allowance.";
const DECISION_STAYS = "You can still approve or reject this employer.";

/**
 * What to tell an admin when "Summarise this employer" fails. The server's own sentences are plain and are
 * used as they are; this adds a title, the wait in words, and whether trying again makes sense. Every one
 * says the decision itself is not affected.
 */
export function describeSummaryError(error: unknown): SummaryProblem {
  if (error instanceof ApiError) {
    switch (error.code) {
      case "ai_limit_reached": {
        const wait = error.retryAfter ? ` That is in ${waitInWords(error.retryAfter)}.` : "";
        return { kind: "limit", title: "You have used this month’s summaries", text: `${error.message}${wait} ${DECISION_STAYS}`, canRetry: false };
      }
      case "ai_busy": {
        const wait = error.retryAfter ? ` Try again in ${waitInWords(error.retryAfter)}.` : " Wait for it to finish, then try again.";
        return { kind: "busy", title: "One at a time", text: `The helper is still working on your last request.${wait}`, canRetry: true };
      }
      case "ai_disabled":
      case "ai_budget_reached":
        return { kind: "off", title: "Summaries aren’t available right now", text: `${error.message} ${DECISION_STAYS}`, canRetry: false };
      case "ai_unavailable":
        return { kind: "retry", title: "The helper is busy", text: `${error.message} ${NOT_COUNTED}`, canRetry: true };
      case "ai_error":
      case "ai_bad_output":
        return { kind: "retry", title: "That didn’t work this time", text: `${error.message} ${NOT_COUNTED}`, canRetry: true };
      default:
    }
    if (error.status === 404) return { kind: "gone", title: "We can’t summarise this one", text: "This employer can’t be found any more. Pick another from the list.", canRetry: false };
    if (error.status === 0) return { kind: "retry", title: "No connection", text: "We couldn’t reach Apptitude. Check your internet and try again.", canRetry: true };
    if (error.status === 429) {
      return { kind: "busy", title: "Too many requests", text: error.retryAfter ? `Please wait ${waitInWords(error.retryAfter)} and try again.` : "Please wait a moment and try again.", canRetry: true };
    }
  }
  return { kind: "other", title: "Something went wrong on our side", text: `Please try again in a moment. ${NOT_COUNTED}`, canRetry: true };
}

/** A short name for each flag. The server's sentence goes under it. */
export const FLAG_TITLE: Record<SummaryFlagKind, string> = {
  personal_email_domain: "Personal email domain",
  incomplete_profile: "Incomplete profile",
  no_company_description: "No company description",
  vague_description: "Vague description",
  no_website: "No website",
  website_mismatch: "Website does not match the company name",
  unclear_business: "Unclear business",
  inconsistent_details: "Details do not line up",
  other: "Other",
};
export const flagTitle = (kind: string) => FLAG_TITLE[kind as SummaryFlagKind] ?? kind.replace(/_/g, " ");
