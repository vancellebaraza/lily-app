import { describe, expect, it } from "vitest";
import type { CompanyProfile } from "@/lib/api/types";
import {
  COMPANY_ITEMS,
  COMPANY_TOTAL,
  companyDoneCount,
  companyPercent,
  filledCompanyItems,
  missingCompanyItems,
} from "./missing";
import { companySchema, isValidWebsite, toFormValues, toInput, WEBSITE_MESSAGE } from "./schema";

const empty: CompanyProfile = {
  company_name: "",
  industry: "",
  size: "",
  location: "",
  website: "",
  description: "",
};

const full: CompanyProfile = {
  company_name: "Otieno Traders",
  industry: "Retail",
  size: "11-50",
  location: "Nairobi",
  website: "https://otieno.example.com",
  description: "We sell hardware across Nairobi.",
};

describe("company helper: the six contract fields", () => {
  it("counts exactly the six fields of the contract, in form order", () => {
    expect(COMPANY_TOTAL).toBe(6);
    expect(COMPANY_ITEMS.map((i) => i.key)).toEqual([
      "company_name",
      "industry",
      "size",
      "location",
      "website",
      "description",
    ]);
    expect(Object.keys(empty).sort()).toEqual(COMPANY_ITEMS.map((i) => i.key).sort());
  });

  it("an empty profile has nothing filled and everything missing", () => {
    expect(filledCompanyItems(empty)).toEqual([]);
    expect(missingCompanyItems(empty)).toHaveLength(6);
    expect(companyDoneCount(empty)).toBe(0);
    expect(companyPercent(empty)).toBe(0);
  });

  it("the demo employer, with only the name filled, is 1 of 6", () => {
    const demo = { ...empty, company_name: "Otieno Traders" };
    expect(filledCompanyItems(demo).map((i) => i.key)).toEqual(["company_name"]);
    expect(missingCompanyItems(demo).map((i) => i.label)).toEqual([
      "Industry",
      "Company size",
      "Location",
      "Website",
      "About the company",
    ]);
    expect(companyDoneCount(demo)).toBe(1);
    expect(companyPercent(demo)).toBe(17);
  });

  it("a field of spaces is empty; a full profile is 6 of 6", () => {
    expect(companyDoneCount({ ...empty, location: "    " })).toBe(0);
    expect(missingCompanyItems(full)).toEqual([]);
    expect(companyDoneCount(full)).toBe(6);
    expect(companyPercent(full)).toBe(100);
  });
});

describe("companySchema: limits and the website rule from the contract", () => {
  const parse = (patch: Partial<CompanyProfile>) => companySchema.safeParse({ ...full, ...patch });
  const message = (patch: Partial<CompanyProfile>, field: string) => {
    const result = parse(patch);
    return result.success ? null : result.error.issues.find((i) => i.path[0] === field)?.message;
  };

  it("accepts an empty profile and a full one", () => {
    expect(companySchema.safeParse(empty).success).toBe(true);
    expect(parse({}).success).toBe(true);
  });

  it("holds each field to its limit (after trimming)", () => {
    expect(parse({ company_name: "a".repeat(200) }).success).toBe(true);
    expect(message({ company_name: "a".repeat(201) }, "company_name")).toBe("Use 200 characters or fewer.");
    expect(message({ industry: "a".repeat(101) }, "industry")).toBe("Use 100 characters or fewer.");
    expect(message({ size: "a".repeat(51) }, "size")).toBe("Use 50 characters or fewer.");
    expect(message({ location: "a".repeat(101) }, "location")).toBe("Use 100 characters or fewer.");
    expect(parse({ description: "a".repeat(5000) }).success).toBe(true);
    expect(message({ description: "a".repeat(5001) }, "description")).toBe("Use 5000 characters or fewer.");
    expect(parse({ company_name: `  ${"a".repeat(200)}  ` }).success).toBe(true);
  });

  it("the website is empty, or http(s) with a host, up to 300 characters", () => {
    expect(isValidWebsite("")).toBe(true);
    expect(isValidWebsite("   ")).toBe(true);
    expect(isValidWebsite("http://a.co")).toBe(true);
    expect(isValidWebsite("HTTPS://a.co/path?x=1")).toBe(true);
    for (const bad of ["otieno.example.com", "ftp://a.co", "https://", "http:// a.co", "javascript:alert(1)"]) {
      expect(isValidWebsite(bad), bad).toBe(false);
    }
    expect(message({ website: "not a link" }, "website")).toBe(WEBSITE_MESSAGE);
    expect(message({ website: `https://a.co/${"x".repeat(300)}` }, "website")).toBe("Use 300 characters or fewer.");
  });

  it("copes with emoji, non-Latin text and a very long word", () => {
    expect(parse({ company_name: "Ōtieno 🚚 李小龍 مؤسسة" }).success).toBe(true);
    expect(parse({ description: "😀".repeat(2000) }).success).toBe(true);
    expect(parse({ company_name: "W".repeat(200) }).success).toBe(true);
  });

  it("toInput trims every field and sends exactly the six keys", () => {
    const input = toInput({ ...toFormValues(full), company_name: "  Otieno  ", website: " https://a.co " });
    expect(Object.keys(input).sort()).toEqual(Object.keys(empty).sort());
    expect(input.company_name).toBe("Otieno");
    expect(input.website).toBe("https://a.co");
  });
});
