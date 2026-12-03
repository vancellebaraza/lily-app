import { ApiError } from "@/lib/api";
import { waitInWords } from "@/features/cvhelper/messages";

export type MatchProblem = {
  kind: "limit" | "busy" | "off" | "retry" | "gone" | "other";
  title: string;
  text: string;
  /** True when pressing the same button again could work. */
  canRetry: boolean;
};

const NOT_COUNTED = "This did not use any of your allowance.";
const PROFILE_STAYS = "The profile below is not affected.";

/**
 * What to tell an employer when "Explain this match" fails. The server's own messages are plain and are
 * used as they are; this adds a title, the wait in words, and whether trying again makes sense. A failure
 * is a limit, the helper being off or busy, or ours: it never blames the employer.
 */
export function describeMatchError(error: unknown): MatchProblem {
  if (error instanceof ApiError) {
    switch (error.code) {
      case "ai_limit_reached": {
        const wait = error.retryAfter ? ` That is in ${waitInWords(error.retryAfter)}.` : "";
        return { kind: "limit", title: "You have used this month’s summaries", text: `${error.message}${wait} ${PROFILE_STAYS}`, canRetry: false };
      }
      case "ai_busy": {
        const wait = error.retryAfter ? ` Try again in ${waitInWords(error.retryAfter)}.` : " Wait for it to finish, then try again.";
        return { kind: "busy", title: "One at a time", text: `The helper is still working on your last request.${wait}`, canRetry: true };
      }
      case "ai_disabled":
      case "ai_budget_reached":
        return { kind: "off", title: "Explaining a match isn’t available right now", text: `${error.message} ${PROFILE_STAYS}`, canRetry: false };
      case "ai_unavailable":
        return { kind: "retry", title: "The helper is busy", text: `${error.message} ${NOT_COUNTED}`, canRetry: true };
      case "ai_error":
      case "ai_bad_output":
        return { kind: "retry", title: "That didn’t work this time", text: `${error.message} ${NOT_COUNTED}`, canRetry: true };
      default:
    }
    if (error.status === 404) {
      return { kind: "gone", title: "We can’t explain this one", text: "The job or this candidate is no longer available. Go back and pick again.", canRetry: false };
    }
    if (error.status === 0) {
      return { kind: "retry", title: "No connection", text: "We couldn’t reach Apptitude. Check your internet and try again.", canRetry: true };
    }
    if (error.status === 429) {
      return { kind: "busy", title: "Too many requests", text: error.retryAfter ? `Please wait ${waitInWords(error.retryAfter)} and try again.` : "Please wait a moment and try again.", canRetry: true };
    }
  }
  return { kind: "other", title: "Something went wrong on our side", text: `Please try again in a moment. ${NOT_COUNTED}`, canRetry: true };
}
