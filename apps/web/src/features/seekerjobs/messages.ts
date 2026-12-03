import { ApiError } from "@/lib/api";
import { waitInWords } from "@/features/cvhelper/messages";

export type ApplyProblem = {
  /** `closed`: the job is gone, so there is nothing to retry. `applied`: it already went through. */
  kind: "closed" | "applied" | "retry" | "wait" | "other";
  title: string;
  text: string;
};

const wait = (seconds: number | null) => (seconds ? `Please wait ${waitInWords(seconds)} and try again.` : "Please wait a moment and try again.");

/**
 * What to tell a seeker for each answer to "apply". Every one the contract can give: 409 already
 * applied, 404 not open, 429 slow down, 403 and 422 (the server's own words), no connection, and
 * anything else. It never blames the seeker.
 */
export function describeApplyError(error: unknown): ApplyProblem {
  if (error instanceof ApiError) {
    if (error.status === 409) {
      return { kind: "applied", title: "You have already applied", text: "You applied for this job before, so we have not sent a second one. You can follow it under Applications." };
    }
    if (error.status === 404) {
      return { kind: "closed", title: "This job is closed", text: "The employer has closed this job or taken it down, so it is not taking applications. Nothing was sent." };
    }
    if (error.status === 429) return { kind: "wait", title: "Too many requests", text: `${wait(error.retryAfter)} Nothing was sent.` };
    if (error.status === 0) {
      return { kind: "retry", title: "No connection", text: "We couldn’t reach Apptitude, so your application was not sent. Check your internet and try again." };
    }
    if (error.status === 403 || error.status === 422) return { kind: "other", title: "We couldn’t send your application", text: `${error.message} Nothing was sent.` };
  }
  return {
    kind: "other",
    title: "Something went wrong on our side",
    text: "We couldn’t confirm that your application was sent. Try again in a moment. If it did go through, it will show under Applications.",
  };
}

/** What to do next when something would not load: slow down (429), or check the connection. */
export function loadHint(error: unknown): string {
  if (error instanceof ApiError && error.status === 429) return `Too many requests. ${wait(error.retryAfter)}`;
  return "Check your connection, then try again.";
}

/** A whole sentence for a list that would not load. */
export function describeLoadError(error: unknown, what: string): string {
  if (error instanceof ApiError && error.status === 429) return loadHint(error);
  return `We couldn’t load ${what}. ${loadHint(error)}`;
}
