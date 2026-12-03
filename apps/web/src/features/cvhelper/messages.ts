import { ApiError } from "@/lib/api";

/** "30 seconds", "about 5 minutes", "about 3 hours", "about 23 days". */
export function waitInWords(seconds: number): string {
  if (seconds < 90) return `${Math.max(1, Math.round(seconds))} seconds`;
  if (seconds < 90 * 60) return `about ${Math.round(seconds / 60)} minutes`;
  if (seconds < 48 * 3600) return `about ${Math.round(seconds / 3600)} hours`;
  return `about ${Math.round(seconds / 86400)} days`;
}

export type AiProblem = {
  kind: "consent" | "limit" | "busy" | "off" | "retry" | "cv" | "file" | "other";
  title: string;
  text: string;
  /** True when pressing the same button again could work. */
  canRetry: boolean;
};

const NOT_COUNTED = "This did not use any of your allowance.";

/**
 * What to tell the seeker when an AI call fails. The server's own messages are plain and are used as
 * they are; this adds a title, the wait in words, and whether trying again makes sense. None of it
 * blames the seeker: a failure is ours, or a limit, or the helper being busy.
 */
export function describeAiError(error: unknown): AiProblem {
  if (error instanceof ApiError) {
    switch (error.code) {
      case "ai_consent_required":
        return { kind: "consent", title: "We need your OK first", text: "Please agree to the CV helper terms, then try again.", canRetry: false };
      case "ai_limit_reached": {
        const wait = error.retryAfter ? ` That is in ${waitInWords(error.retryAfter)}.` : "";
        return { kind: "limit", title: "You have used this month’s turns", text: `${error.message}${wait}`, canRetry: false };
      }
      case "ai_busy":
        return { kind: "busy", title: "One at a time", text: "The helper is still working on your last request. Wait for it to finish, then try again.", canRetry: true };
      case "ai_disabled":
      case "ai_budget_reached":
        return { kind: "off", title: "The CV helper isn’t available right now", text: `${error.message} Your profile and CV are not affected.`, canRetry: false };
      case "ai_unavailable":
        return { kind: "retry", title: "The helper is busy", text: `${error.message} ${NOT_COUNTED}`, canRetry: true };
      case "ai_error":
      case "ai_bad_output":
        return { kind: "retry", title: "That didn’t work this time", text: `${error.message} ${NOT_COUNTED}`, canRetry: true };
      default:
    }
    if (error.status === 404) {
      return { kind: "cv", title: "We need your CV first", text: "Upload your CV on your profile, then come back.", canRetry: false };
    }
    if (error.status === 422) {
      return { kind: "file", title: "We couldn’t read that", text: error.message, canRetry: false };
    }
    if (error.status === 0) {
      return { kind: "retry", title: "No connection", text: "We couldn’t reach Apptitude. Check your internet and try again.", canRetry: true };
    }
  }
  return { kind: "other", title: "Something went wrong on our side", text: `Please try again in a moment. ${NOT_COUNTED}`, canRetry: true };
}
