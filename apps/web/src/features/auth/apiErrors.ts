import type { FieldPath, FieldValues, UseFormSetError } from "react-hook-form";
import { ApiError } from "@/lib/api";

/**
 * Puts the API's field errors under the matching fields.
 * `knownFields` is a list of field names, or a function that says whether a key is a field here.
 * Returns a message for the top of the form when something is left over:
 * an error with no field, or a field this form does not have.
 */
export function showApiError<T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
  knownFields: readonly string[] | ((field: string) => boolean),
): string | null {
  if (!(error instanceof ApiError)) return "Something went wrong. Please try again.";

  const isKnown = typeof knownFields === "function" ? knownFields : (f: string) => knownFields.includes(f);

  let placed = 0;
  for (const [field, message] of Object.entries(error.fields)) {
    if (isKnown(field)) {
      setError(field as FieldPath<T>, { type: "server", message });
      placed += 1;
    }
  }

  const hasUnplaced = Object.keys(error.fields).length > placed;
  if (placed > 0 && !hasUnplaced) return null;
  return error.message;
}
