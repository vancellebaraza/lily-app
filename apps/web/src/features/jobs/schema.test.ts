import { describe, expect, it } from "vitest";
import { EMPTY_JOB, fromJob, gapsIn, hasPlaceholder, jobSchema, toInput, validSalary, validYears } from "./schema";
import type { JobFormValues } from "./schema";

const ok: JobFormValues = { ...EMPTY_JOB, title: "Shop supervisor" };
const messages = (values: JobFormValues) => {
  const result = jobSchema.safeParse(values);
  return result.success ? {} : Object.fromEntries(result.error.issues.map((i) => [i.path.join("."), i.message]));
};

describe("job form validation", () => {
  it("only the title is required", () => {
    expect(messages(ok)).toEqual({});
    expect(messages({ ...ok, title: "   " })).toEqual({ title: "Enter a job title." });
  });

  it("limits: title 200, place 100, description 5,000, counted after trimming", () => {
    expect(messages({ ...ok, title: "a".repeat(201) }).title).toBe("Use 200 characters or fewer.");
    expect(messages({ ...ok, title: ` ${"a".repeat(200)} ` })).toEqual({});
    expect(messages({ ...ok, location: "a".repeat(101) }).location).toBe("Use 100 characters or fewer.");
    expect(messages({ ...ok, description: "a".repeat(5001) }).description).toBe("Use 5,000 characters or fewer.");
    expect(messages({ ...ok, description: "a".repeat(5000) })).toEqual({});
  });

  it("years: 0 to 60, one decimal, empty means 0", () => {
    for (const good of ["", "0", "2", "2.5", "60", " 3 "]) expect(validYears(good)).toBe(true);
    for (const bad of ["61", "-1", "2.55", "abc", "1,5", "60.1"]) expect(validYears(bad)).toBe(false);
    expect(messages({ ...ok, years: "61" }).years).toBe("Enter a number from 0 to 60, with at most one decimal.");
  });

  it("pay: a whole amount from 0 to 10,000,000, commas allowed, empty means no ceiling", () => {
    for (const good of ["", "0", "60000", "60,000", "10000000"]) expect(validSalary(good)).toBe(true);
    for (const bad of ["10000001", "-5", "1.5", "sixty"]) expect(validSalary(bad)).toBe(false);
    expect(messages({ ...ok, salary: "1.5" }).salary).toMatch(/whole amount in shillings/);
  });

  it("skills: up to 20, a name on every row, years like the others, no duplicates after trimming and lower-casing", () => {
    expect(messages({ ...ok, skills: [{ name: "  ", years: "" }] })["skills.0.name"]).toBe("Name the skill, or remove this row.");
    expect(messages({ ...ok, skills: [{ name: "excel", years: "70" }] })["skills.0.years"]).toMatch(/0 to 60/);
    expect(messages({ ...ok, skills: [{ name: "Excel", years: "" }, { name: " excel ", years: "2" }] })["skills.1.name"]).toBe("You already listed this skill.");
    expect(messages({ ...ok, skills: Array.from({ length: 21 }, (_, i) => ({ name: `s${i}`, years: "" })) }).skills).toBe("Add up to 20 skills.");
    expect(messages({ ...ok, skills: Array.from({ length: 20 }, (_, i) => ({ name: `s${i}`, years: "" })) })).toEqual({});
    expect(messages({ ...ok, skills: [{ name: "a".repeat(81), years: "" }] })["skills.0.name"]).toBe("Use 80 characters or fewer.");
  });

  it("builds the exact body the API takes", () => {
    const input = toInput({ title: " Shop supervisor ", location: " Nairobi ", years: "2.5", salary: "60,000", description: " Run it. ", skills: [{ name: " Cash  Handling ", years: "" }, { name: "Excel", years: "3" }] });
    expect(input).toEqual({
      title: "Shop supervisor",
      description: "Run it.",
      location: "Nairobi",
      min_experience_years: 2.5,
      salary_max: 60000,
      skills: [{ name: "cash handling", min_years: 0 }, { name: "excel", min_years: 3 }],
    });
    expect(toInput(ok)).toMatchObject({ min_experience_years: 0, salary_max: null, skills: [] });
    expect(Object.keys(toInput(ok)).sort()).toEqual(["description", "location", "min_experience_years", "salary_max", "skills", "title"]);
  });

  it("reads a job back into form text", () => {
    const values = fromJob({ id: "1", title: "T", description: "D", location: "L", min_experience_years: 0, salary_max: null, status: "draft", skills: [{ name: "excel", min_years: 2 }, { name: "sql", min_years: 0 }], applicant_count: 0, created_at: "", updated_at: "" });
    expect(values).toEqual({ title: "T", description: "D", location: "L", years: "", salary: "", skills: [{ name: "excel", years: "2" }, { name: "sql", years: "" }] });
  });
});

describe("placeholders", () => {
  it("any [add ...] marker counts, case-insensitively", () => {
    for (const text of ["[add detail]", "Hours: [Add detail]", "[add the pay]"]) expect(hasPlaceholder(text)).toBe(true);
    for (const text of ["", "add detail", "[detail]", undefined, null]) expect(hasPlaceholder(text)).toBe(false);
  });

  it("names the fields that still have one", () => {
    expect(gapsIn({ title: "[add detail]", location: "Nairobi", description: "ok" }).map((g) => g.field)).toEqual(["title"]);
    expect(gapsIn({ title: "T", location: "[add detail]", description: "x [add detail]" }).map((g) => g.field)).toEqual(["description", "location"]);
    expect(gapsIn({ title: "T", location: "", description: "" })).toEqual([]);
  });
});
