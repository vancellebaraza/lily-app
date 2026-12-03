import { describe, expect, it } from "vitest";
import { loginSchema, signupSchema } from "./schemas";
import { homeFor } from "./routes";

const goodSignup = {
  role: "seeker",
  full_name: "Wanjiru Kamau",
  email: "wanjiru@example.com",
  phone: "0712 345 678",
  password: "ten-chars-ok",
};

function messages(result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) {
  // The form shows the first message for each field, so keep only that one.
  const first: Record<string, string> = {};
  for (const issue of result.error?.issues ?? []) {
    const key = String(issue.path[0]);
    if (!(key in first)) first[key] = issue.message;
  }
  return first;
}

describe("loginSchema", () => {
  it("accepts an email and a password", () => {
    expect(loginSchema.safeParse({ email: "a@b.co", password: "x" }).success).toBe(true);
  });

  it("explains what is missing", () => {
    expect(messages(loginSchema.safeParse({ email: "", password: "" }))).toEqual({
      email: "Enter your email.",
      password: "Enter your password.",
    });
  });

  it("rejects an email without a domain", () => {
    expect(messages(loginSchema.safeParse({ email: "wanjiru@", password: "x" })).email).toBe(
      "Enter a valid email address.",
    );
  });
});

describe("signupSchema", () => {
  it("accepts a good form", () => {
    expect(signupSchema.safeParse(goodSignup).success).toBe(true);
  });

  it("accepts 07xx, 01xx and +254 phone numbers", () => {
    for (const phone of ["0712345678", "0112345678", "+254712345678", "254 712 345 678"]) {
      expect(signupSchema.safeParse({ ...goodSignup, phone }).success).toBe(true);
    }
  });

  it("rejects a phone number that is not Kenyan", () => {
    expect(messages(signupSchema.safeParse({ ...goodSignup, phone: "12345" })).phone).toBe(
      "Enter a valid Kenyan phone number.",
    );
  });

  it("needs a password of at least 10 characters", () => {
    expect(messages(signupSchema.safeParse({ ...goodSignup, password: "123456789" })).password).toBe(
      "Use at least 10 characters.",
    );
    expect(signupSchema.safeParse({ ...goodSignup, password: "1234567890" }).success).toBe(true);
  });

  it("makes the person choose seeker or employer", () => {
    const withoutRole: Partial<typeof goodSignup> = { ...goodSignup };
    delete withoutRole.role;
    expect(messages(signupSchema.safeParse(withoutRole)).role).toBe("Choose how you will use Apptitude.");
    expect(signupSchema.safeParse({ ...goodSignup, role: "admin" }).success).toBe(false);
  });
});

describe("homeFor", () => {
  const base = {
    id: "1",
    email: "a@b.co",
    full_name: "A",
    phone: "254712345678",
    email_verified: true,
  };

  it("sends each role to its own home", () => {
    expect(homeFor({ ...base, role: "seeker", approval_status: null })).toBe("/seeker");
    expect(homeFor({ ...base, role: "admin", approval_status: null })).toBe("/admin");
    expect(homeFor({ ...base, role: "employer", approval_status: "approved" })).toBe("/employer");
  });

  it("keeps employers on the pending screen until approved", () => {
    expect(homeFor({ ...base, role: "employer", approval_status: "pending" })).toBe("/pending-approval");
    expect(homeFor({ ...base, role: "employer", approval_status: "rejected" })).toBe("/pending-approval");
  });
});
