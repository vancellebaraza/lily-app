import { describe, expect, it } from "vitest";
import { createApi } from "@/lib/api/client";
import { createMemoryStore, createMockFetch, mockCompleteness } from "@/lib/api/mock";
import { doneCount, missingItems, PROFILE_ITEMS } from "./missing";

type Profile = Parameters<typeof missingItems>[0];

const empty = {
  headline: "",
  summary: "",
  location: "",
  expected_salary: null,
  availability: "now",
  skills: [],
  experience: [],
  education: [],
  completeness: 0,
  cv: null,
} as unknown as Profile;

const filled = {
  headline: "Electrician",
  summary: "Five years of wiring homes.",
  location: "Nairobi",
  expected_salary: 60000,
  skills: [{ name: "Wiring", years: 5 }],
  experience: [{ company: "Bright Ltd", title: "Electrician", start: "2020-01-01", end: null, description: "Homes." }],
  education: [{ school: "Kenya Poly", qualification: "Diploma" }],
};

const CV = { filename: "cv.pdf", size: 1000, uploaded_at: "2026-01-01T00:00:00Z" };

describe("missingItems", () => {
  it("lists all eight items in the order of the plan for a blank profile", () => {
    expect(PROFILE_ITEMS).toHaveLength(8);
    expect(missingItems(empty).map((i) => i.label)).toEqual([
      "Headline",
      "Summary",
      "Location",
      "Expected salary",
      "Skills",
      "Work history",
      "Education",
      "CV",
    ]);
    expect(doneCount(empty)).toBe(0);
  });

  it("drops an item once it is filled and counts what is done", () => {
    const p = { ...empty, headline: "Electrician", skills: filled.skills } as Profile;
    const keys = missingItems(p).map((i) => i.key);
    expect(keys).not.toContain("headline");
    expect(keys).not.toContain("skills");
    expect(doneCount(p)).toBe(2);
  });

  it("treats spaces as empty and a salary of zero as filled in", () => {
    expect(missingItems({ ...empty, headline: "   " } as Profile).map((i) => i.key)).toContain("headline");
    expect(missingItems({ ...empty, expected_salary: 0 } as Profile).map((i) => i.key)).not.toContain("salary");
  });

  it("is empty for a full profile with a CV", () => {
    const p = { ...empty, ...filled, completeness: 100, cv: CV } as Profile;
    expect(missingItems(p)).toEqual([]);
    expect(doneCount(p)).toBe(8);
  });

  it("agrees with the mock server's score for every combination of the eight items", () => {
    const weight: Record<string, number> = {
      headline: 10,
      summary: 15,
      location: 10,
      salary: 5,
      skills: 20,
      experience: 20,
      education: 10,
      cv: 10,
    };
    for (let mask = 0; mask < 256; mask += 1) {
      const p = {
        ...empty,
        headline: mask & 1 ? filled.headline : "",
        summary: mask & 2 ? filled.summary : "",
        location: mask & 4 ? filled.location : "",
        expected_salary: mask & 8 ? filled.expected_salary : null,
        skills: mask & 16 ? filled.skills : [],
        experience: mask & 32 ? filled.experience : [],
        education: mask & 64 ? filled.education : [],
        cv: mask & 128 ? CV : null,
      } as Profile;
      const missing = new Set(missingItems(p).map((i) => i.key));
      const sum = PROFILE_ITEMS.filter((i) => !missing.has(i.key)).reduce((s, i) => s + weight[i.key], 0);
      expect(sum).toBe(mockCompleteness(p as never, p.cv !== null));
    }
  });

  it("works on what the mock API returns", async () => {
    const api = createApi(createMockFetch(createMemoryStore()));
    await api.login({ email: "seeker@lily.test", password: "lily-demo-1234" });
    const saved = await api.saveSeekerProfile({ ...filled, availability: "now" } as never);
    expect(missingItems(saved).map((i) => i.key)).toEqual(saved.cv ? [] : ["cv"]);
  });
});
