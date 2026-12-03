import { ApiError } from "@/lib/api";
import { waitInWords } from "@/features/cvhelper/messages";

export type JobProblem = {
  kind: "limit" | "busy" | "off" | "retry" | "other";
  title: string;
  text: string;
  /** True when pressing the same button again could work. */
  canRetry: boolean;
};

const NOT_COUNTED = "This did not use any of your allowance.";

/**
 * What to tell an employer when the AI job draft fails. The server's own messages are plain and are used
 * as they are; this adds a title, the wait in words, and whether trying again makes sense. A failure is
 * ours, or a limit, or the helper being busy: it never blames the employer.
 */
export function describeDraftError(error: unknown): JobProblem {
  if (error instanceof ApiError) {
    switch (error.code) {
      case "ai_limit_reached": {
        const wait = error.retryAfter ? ` That is in ${waitInWords(error.retryAfter)}.` : "";
        return { kind: "limit", title: "You have used this month’s drafts", text: `${error.message}${wait} You can still write the job yourself.`, canRetry: false };
      }
      case "ai_busy":
        return { kind: "busy", title: "One at a time", text: "The helper is still working on your last request. Wait for it to finish, then try again.", canRetry: true };
      case "ai_disabled":
      case "ai_budget_reached":
        return { kind: "off", title: "Drafting with AI isn’t available right now", text: `${error.message} You can still write the job yourself.`, canRetry: false };
      case "ai_unavailable":
        return { kind: "retry", title: "The helper is busy", text: `${error.message} ${NOT_COUNTED}`, canRetry: true };
      case "ai_error":
      case "ai_bad_output":
        return { kind: "retry", title: "That didn’t work this time", text: `${error.message} ${NOT_COUNTED}`, canRetry: true };
      default:
    }
    if (error.status === 0) {
      return { kind: "retry", title: "No connection", text: "We couldn’t reach Apptitude. Check your internet and try again.", canRetry: true };
    }
  }
  return { kind: "other", title: "Something went wrong on our side", text: `Please try again in a moment. ${NOT_COUNTED}`, canRetry: true };
}

export type ActionKind = "save" | "publish" | "close";

/**
 * A sentence for when the API refuses a save, publish or close. 409 means the job is not in the state
 * we thought (someone, or another tab, changed it); the screen then reads the job again.
 */
export function describeActionError(error: unknown, action: ActionKind): { text: string; stale: boolean } {
  const verb = action === "save" ? "save this job" : action === "publish" ? "publish this job" : "close this job";
  if (error instanceof ApiError) {
    if (error.status === 409) {
      return {
        text:
          action === "close"
            ? "This job is not published any more, so it can’t be closed. We have refreshed it below."
            : action === "publish"
              ? "This job was already published or closed, so it can’t be published again. We have refreshed it below."
              : "This job has been closed and can’t be changed. We have refreshed it below.",
        stale: true,
      };
    }
    if (error.status === 404) return { text: "We couldn’t find this job. It may have been removed. Go back to your jobs and look again.", stale: false };
    if (error.status === 0) return { text: `We couldn’t reach Apptitude, so we didn’t ${verb}. Check your connection and try again.`, stale: false };
    if (error.status === 429) {
      return { text: error.retryAfter ? `Too many requests. Please wait ${waitInWords(error.retryAfter)} and try again.` : "Too many requests. Please wait a moment and try again.", stale: false };
    }
    if (error.status === 422) return { text: error.message, stale: false };
    return { text: `We couldn’t ${verb}. Nothing was changed. Please try again.`, stale: false };
  }
  return { text: `We couldn’t ${verb}. Nothing was changed. Please try again.`, stale: false };
}
