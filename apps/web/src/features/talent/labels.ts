import type { Availability } from "@/lib/api";
import { formatKes } from "@/lib/format";

export const AVAILABILITY_LABEL: Record<Availability, string> = {
  now: "Available now",
  "1_month": "Available in 1 month",
  "3_months": "Available in 3 months",
};

export const availabilityLabel = (value: Availability) => AVAILABILITY_LABEL[value] ?? "";

/** "6 years", "1 year", "Under a year". */
export function yearsLabel(years: number): string {
  if (years <= 0) return "No work experience listed";
  if (years < 1) return "Under a year of experience";
  const whole = Math.round(years * 10) / 10;
  return `${whole} ${whole === 1 ? "year" : "years"} of experience`;
}

export const salaryLabel = (amount: number | null) => (amount === null ? "Salary not given" : `Expects ${formatKes(amount)} a month`);
