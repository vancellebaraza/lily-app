import type { FieldPath, FieldValues, UseFormSetError } from "react-hook-form";
import { ApiError } from "@/lib/api";

/**
 * Puts the API's field errors under the matching fields.
 * Returns a message for the top of the form when something is left over:
 * an error with no field, or a field this form does not have.
 */
export function showApiError<T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
  knownFields: readonly string[],
): string | null {
  if (!(error instanceof ApiError)) return "Something went wrong. Please try again.";

  let placed = 0;
  for (const [field, message] of Object.entries(error.fields)) {
    if (knownFields.includes(field)) {
      setError(field as FieldPath<T>, { type: "server", message });
      placed += 1;
    }
  }

  const hasUnplaced = Object.keys(error.fields).length > placed;
  if (placed > 0 && !hasUnplaced) return null;
  return error.message;
}
