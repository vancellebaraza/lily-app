import type { CompanyProfile } from "@/lib/api/types";

export type CompanyItem = {
  key: keyof CompanyProfile;
  label: string;
  done: (profile: CompanyProfile) => boolean;
};

/**
 * The six fields of the contract's company profile, in the order the form shows them. All six count,
 * each the same: a field is filled when it has something other than spaces. The contract has no
 * completeness number for employers, so this is the only count there is.
 */
export const COMPANY_ITEMS: readonly CompanyItem[] = [
  { key: "company_name", label: "Company name", done: (p) => p.company_name.trim() !== "" },
  { key: "industry", label: "Industry", done: (p) => p.industry.trim() !== "" },
  { key: "size", label: "Company size", done: (p) => p.size.trim() !== "" },
  { key: "location", label: "Location", done: (p) => p.location.trim() !== "" },
  { key: "website", label: "Website", done: (p) => p.website.trim() !== "" },
  { key: "description", label: "About the company", done: (p) => p.description.trim() !== "" },
];

export const COMPANY_TOTAL = COMPANY_ITEMS.length;

/** The fields still empty, in form order. */
export function missingCompanyItems(profile: CompanyProfile): CompanyItem[] {
  return COMPANY_ITEMS.filter((item) => !item.done(profile));
}

/** The fields filled in. */
export function filledCompanyItems(profile: CompanyProfile): CompanyItem[] {
  return COMPANY_ITEMS.filter((item) => item.done(profile));
}

export function companyDoneCount(profile: CompanyProfile): number {
  return filledCompanyItems(profile).length;
}

/** 0 to 100, for the ring. Worked out here because the API sends no number for employers. */
export function companyPercent(profile: CompanyProfile): number {
  return Math.round((companyDoneCount(profile) / COMPANY_TOTAL) * 100);
}
