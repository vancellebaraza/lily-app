import { describe, expect, it } from "vitest";
import type { SeekerProfile } from "@/lib/api/types";
import { improveHint, profileSchema, toFormValues, toInput, type ProfileFormValues } from "./schema";

const good: ProfileFormValues = {
  headline: "Electrician",
  summary: "",
  location: "Nairobi",
  expected_salary: "",
  availability: "now",
  skills: [{ name: "Wiring", years: "5" }],
  experience: [{ company: "Bright", title: "Electrician", start: "2020-01-01", end: "", description: "" }],
  education: [{ school: "Poly", qualification: "Diploma", start: "2015-01-01", end: "2017-01-01" }],
};

function messages(values: unknown) {
  const result = profileSchema.safeParse(values);
  const found: Record<string, string> = {};
  if (!result.success) {
    for (const issue of result.error.issues) {
      const key = issue.path.join(".");
      if (!(key in found)) found[key] = issue.message;
    }
  }
  return found;
}

describe("profileSchema", () => {
  it("accepts a good profile, even an empty one", () => {
    expect(profileSchema.safeParse(good).success).toBe(true);
    expect(
      profileSchema.safeParse({ ...good, skills: [], experience: [], education: [] }).success,
    ).toBe(true);
  });

  it("checks each row and says where the problem is", () => {
    const found = messages({
      ...good,
      skills: [{ name: "", years: "abc" }],
      experience: [{ company: "", title: "", start: "", end: "", description: "" }],
      education: [{ school: "", qualification: "", start: "", end: "" }],
    });
    expect(found["skills.0.name"]).toBe("Enter a skill.");
    expect(found["skills.0.years"]).toBe("Enter years from 0 to 60, with at most one decimal.");
    expect(found["experience.0.company"]).toBe("Enter the company.");
    expect(found["experience.0.start"]).toBe("Choose a date.");
    expect(found["education.0.school"]).toBe("Enter the school.");
    expect(found["education.0.qualification"]).toBe("Enter the qualification.");
  });

  it("keeps years between 0 and 60 with at most one decimal", () => {
    const years = (value: string) => messages({ ...good, skills: [{ name: "x", years: value }] })["skills.0.years"];
    expect(years("61")).toBeDefined();
    expect(years("60")).toBeUndefined();
    expect(years("2.5")).toBeUndefined();
    expect(years("2.55")).toBeDefined();
    expect(years("-1")).toBeDefined();
  });

  it("refuses the same skill twice, ignoring case and spaces", () => {
    const found = messages({
      ...good,
      skills: [
        { name: "Wiring", years: "1" },
        { name: " wiring", years: "2" },
      ],
    });
    expect(found["skills.1.name"]).toBe("You already added this skill.");
    expect(found["skills.0.name"]).toBeUndefined();
  });

  it("lets education dates stay empty", () => {
    const found = messages({ ...good, education: [{ ...good.education[0], start: "", end: "" }] });
    expect(found["education.0.start"]).toBeUndefined();
    expect(found["education.0.end"]).toBeUndefined();
  });

  it("stops text at the contract's lengths", () => {
    expect(messages({ ...good, headline: "x".repeat(201) }).headline).toBe("Use 200 characters or fewer.");
    expect(messages({ ...good, headline: "x".repeat(200) }).headline).toBeUndefined();
    expect(messages({ ...good, summary: "x".repeat(5001) }).summary).toBeDefined();
    expect(messages({ ...good, location: "x".repeat(101) }).location).toBeDefined();
    expect(messages({ ...good, skills: [{ name: "x".repeat(81), years: "1" }] })["skills.0.name"]).toBeDefined();
  });

  it("wants whole shillings for expected pay", () => {
    expect(messages({ ...good, expected_salary: "50000.5" }).expected_salary).toContain("whole number");
    expect(messages({ ...good, expected_salary: "10000001" }).expected_salary).toBeDefined();
    expect(messages({ ...good, expected_salary: "10000000" }).expected_salary).toBeUndefined();
    expect(messages({ ...good, expected_salary: "50000" }).expected_salary).toBeUndefined();
  });

  it("makes the end date come after the start", () => {
    const found = messages({
      ...good,
      experience: [{ ...good.experience[0], start: "2020-05-01", end: "2020-01-01" }],
    });
    expect(found["experience.0.end"]).toBe("The end date must be after the start.");
  });

  it("stops at 30 skills, 20 jobs and 10 schools", () => {
    const skill = { name: "x", years: "1" };
    expect(messages({ ...good, skills: Array(30).fill(skill) }).skills).toBeUndefined();
    expect(messages({ ...good, skills: Array(31).fill(skill) }).skills).toBe("You can add up to 30 here.");
    expect(messages({ ...good, experience: Array(21).fill(good.experience[0]) }).experience).toBe(
      "You can add up to 20 here.",
    );
    expect(messages({ ...good, education: Array(11).fill(good.education[0]) }).education).toBe(
      "You can add up to 10 here.",
    );
  });
});

describe("toInput", () => {
  it("turns text into numbers and empty end dates into null", () => {
    const input = toInput({ ...good, expected_salary: "45000" });
    expect(input.expected_salary).toBe(45000);
    expect(input.skills).toEqual([{ name: "Wiring", years: 5 }]);
    expect(input.experience[0].end).toBeNull();
    expect(input.education[0].end).toBe("2017-01-01");
  });

  it("sends expected_salary as null when empty, and never sends completeness", () => {
    const input = toInput(good);
    expect(input.expected_salary).toBeNull();
    expect("completeness" in input).toBe(false);
  });

  it("leaves empty education dates out instead of sending null", () => {
    const input = toInput({ ...good, education: [{ ...good.education[0], start: "", end: "" }] });
    expect(input.education[0]).toEqual({ school: "Poly", qualification: "Diploma" });
    expect("start" in input.education[0]).toBe(false);
    expect("end" in input.education[0]).toBe(false);
  });

  it("keeps null for a current job, which the contract allows", () => {
    expect(toInput(good).experience[0].end).toBeNull();
  });

  it("round-trips through toFormValues", () => {
    const profile: SeekerProfile = { ...toInput(good), completeness: 50, cv: null };
    expect(toInput(toFormValues(profile))).toEqual(toInput(good));
  });
});

describe("improveHint", () => {
  const base: SeekerProfile = { ...toInput(good), completeness: 40, cv: null };

  it("names what is missing, including the CV", () => {
    expect(improveHint(base)).toBe(
      "Add a short summary, the pay you expect and your CV to raise this.",
    );
  });

  it("asks only for the CV when everything else is filled in", () => {
    const all: SeekerProfile = { ...base, summary: "x", expected_salary: 1, completeness: 90 };
    expect(improveHint(all)).toBe("Add your CV to raise this.");
  });

  it("is quiet about the CV once there is one", () => {
    const cv = { filename: "cv.pdf", size: 10, uploaded_at: "2026-11-01T10:00:00Z" };
    const all: SeekerProfile = { ...base, summary: "x", expected_salary: 1, completeness: 99, cv };
    expect(improveHint(all)).toBe("Your details are filled in.");
  });

  it("says when it is complete", () => {
    expect(improveHint({ ...base, completeness: 100 })).toBe("Your profile is complete.");
  });
});
