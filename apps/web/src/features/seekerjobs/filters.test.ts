import { describe, expect, it } from "vitest";
import { checkForm, cleanSkill, EMPTY_BROWSE, formFromQuery, hasFilters, paramsFromForm, queryFromForm } from "./filters";

describe("browse filters", () => {
  it("clean a skill the way the API matches it: trimmed, one space, lower case", () => {
    expect(cleanSkill("  Customer   SERVICE ")).toBe("customer service");
  });

  it("send only the filters that have something in them", () => {
    expect(paramsFromForm(EMPTY_BROWSE)).toEqual({});
    expect(paramsFromForm({ q: "  accountant ", location: "", skill: " Excel " })).toEqual({ q: "accountant", skill: "excel" });
    expect(paramsFromForm({ q: "", location: "Nairobi", skill: "" })).toEqual({ location: "Nairobi" });
    expect(hasFilters(EMPTY_BROWSE)).toBe(false);
    expect(hasFilters({ ...EMPTY_BROWSE, skill: "excel" })).toBe(true);
    expect(hasFilters({ ...EMPTY_BROWSE, q: "   " })).toBe(false);
  });

  it("write the address bar without the empty ones, and read it back to the same form", () => {
    expect(queryFromForm(EMPTY_BROWSE)).toBe("");
    const form = { q: "delivery rider", location: "Mombasa", skill: "riding" };
    const query = queryFromForm(form);
    expect(query).toBe("q=delivery+rider&location=Mombasa&skill=riding");
    expect(formFromQuery(new URLSearchParams(query))).toEqual(form);
  });

  it("cut what is too long when reading the address, and read nothing as empty", () => {
    const form = formFromQuery(new URLSearchParams({ q: "x".repeat(300), location: "y".repeat(300), skill: "z".repeat(300) }));
    expect(form.q).toHaveLength(100);
    expect(form.location).toHaveLength(100);
    expect(form.skill).toHaveLength(80);
    expect(formFromQuery(new URLSearchParams(""))).toEqual(EMPTY_BROWSE);
  });

  it("check the API's limits before sending: 100, 100 and 80 characters", () => {
    expect(checkForm({ q: "x".repeat(100), location: "y".repeat(100), skill: "z".repeat(80) })).toEqual({});
    expect(checkForm({ q: "x".repeat(101), location: "", skill: "" })).toEqual({ q: "Use 100 characters or fewer." });
    expect(checkForm({ q: "", location: "y".repeat(101), skill: "z".repeat(81) })).toEqual({
      location: "Use 100 characters or fewer.",
      skill: "Use 80 characters or fewer.",
    });
  });
});
