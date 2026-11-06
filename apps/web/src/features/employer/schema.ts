import { z } from "zod";
import { COMPANY_LIMITS } from "@/lib/api/types";
import type { CompanyProfile } from "@/lib/api/types";

/**
 * The company form keeps all six fields as text, exactly like the contract. Text is trimmed before it
 * is sent. The limits are the contract's, counted in characters after trimming.
 */

const tooLong = (max: number) => `Use ${max} characters or fewer.`;
export const WEBSITE_MESSAGE = "Enter a valid web address starting with http:// or https://.";

/** Empty, or an http:// or https:// address with a host. */
export function isValidWebsite(value: string): boolean {
  const text = value.trim();
  if (text === "") return true;
  if (!/^https?:\/\//i.test(text)) return false;
  try {
    return new URL(text).hostname.length > 0;
  } catch {
    return false;
  }
}

const text = (key: keyof CompanyProfile) =>
  z.string().refine((value) => value.trim().length <= COMPANY_LIMITS[key], tooLong(COMPANY_LIMITS[key]));

export const companySchema = z.object({
  company_name: text("company_name"),
  industry: text("industry"),
  size: text("size"),
  location: text("location"),
  website: text("website").refine(isValidWebsite, WEBSITE_MESSAGE),
  description: text("description"),
});

export type CompanyFormValues = z.infer<typeof companySchema>;

export const COMPANY_FIELDS = ["company_name", "industry", "size", "location", "website", "description"] as const;

export function toFormValues(profile: CompanyProfile): CompanyFormValues {
  return { ...profile };
}

export function toInput(values: CompanyFormValues): CompanyProfile {
  return {
    company_name: values.company_name.trim(),
    industry: values.industry.trim(),
    size: values.size.trim(),
    location: values.location.trim(),
    website: values.website.trim(),
    description: values.description.trim(),
  };
}
