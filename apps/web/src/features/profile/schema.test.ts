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
  education: [{ school: "Poly", qualification: "", start: "2015-01-01", end: "2017-01-01" }],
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
    expect(found["skills.0.years"]).toBe("Enter years from 0 to 60.");
    expect(found["experience.0.company"]).toBe("Enter the company.");
    expect(found["experience.0.start"]).toBe("Choose a date.");
    expect(found["education.0.school"]).toBe("Enter the school.");
  });

  it("keeps years between 0 and 60", () => {
    expect(messages({ ...good, skills: [{ name: "x", years: "61" }] })["skills.0.years"]).toBeDefined();
    expect(messages({ ...good, skills: [{ name: "x", years: "60" }] })["skills.0.years"]).toBeUndefined();
  });

  it("wants whole shillings for expected pay", () => {
    expect(messages({ ...good, expected_salary: "50000.5" }).expected_salary).toBe(
      "Enter a whole number of shillings.",
    );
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

  it("leaves expected_salary out when empty, and never sends completeness", () => {
    const input = toInput(good);
    expect("expected_salary" in input).toBe(false);
    expect("completeness" in input).toBe(false);
  });

  it("round-trips through toFormValues", () => {
    const profile: SeekerProfile = { ...toInput(good), completeness: 50 };
    expect(toInput(toFormValues(profile))).toEqual(toInput(good));
  });
});

describe("improveHint", () => {
  const base: SeekerProfile = { ...toInput(good), completeness: 40 };

  it("names what is missing", () => {
    expect(improveHint(base)).toBe("Add a short summary and the pay you expect to raise this.");
  });

  it("says when it is complete", () => {
    expect(improveHint({ ...base, completeness: 100 })).toBe("Your profile is complete.");
  });
});
