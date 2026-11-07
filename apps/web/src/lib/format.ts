/** Formats whole shillings as "KES 1,500". */
export function formatKes(amount: number): string {
  return `KES ${Math.round(amount).toLocaleString("en-US")}`;
}

/**
 * Turns 07xx, 01xx, +254… or 254… into 254 plus 9 digits.
 * Returns null when the number cannot be a Kenyan mobile number.
 */
export function normalisePhone(input: string): string | null {
  const digits = input.replace(/[\s\-().]/g, "").replace(/^\+/, "");
  if (!/^\d+$/.test(digits)) return null;
  let national: string;
  if (digits.startsWith("254")) national = digits.slice(3);
  else if (digits.startsWith("0")) national = digits.slice(1);
  else national = digits;
  return /^[17]\d{8}$/.test(national) ? `254${national}` : null;
}

/** "8 Nov 2026", in Nairobi time. An unreadable value gives an empty string, not "Invalid Date". */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Nairobi" }).format(date);
}

/** A count for a tile: "1,284", or "1,000+" when we stopped reading pages. */
export function formatCount(count: number, capped = false): string {
  return `${count.toLocaleString("en-US")}${capped ? "+" : ""}`;
}
