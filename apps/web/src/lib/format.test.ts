import { describe, expect, it } from "vitest";
import { formatKes, normalisePhone } from "./format";

describe("formatKes", () => {
  it("adds the currency and thousands separator", () => {
    expect(formatKes(1500)).toBe("KES 1,500");
    expect(formatKes(0)).toBe("KES 0");
  });
});

describe("normalisePhone", () => {
  it.each([
    ["0712345678", "254712345678"],
    ["0112345678", "254112345678"],
    ["+254712345678", "254712345678"],
    ["254 712 345 678", "254712345678"],
  ])("accepts %s", (input, expected) => {
    expect(normalisePhone(input)).toBe(expected);
  });

  it.each(["12345", "0212345678", "abc", "07123456789"])("rejects %s", (input) => {
    expect(normalisePhone(input)).toBeNull();
  });
});
