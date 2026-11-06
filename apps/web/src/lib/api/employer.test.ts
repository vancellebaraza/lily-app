import { describe, expect, it, vi } from "vitest";
import { createApi } from "./client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "./mock";
import type { CompanyProfile } from "./types";

const full: CompanyProfile = {
  company_name: "Otieno Traders Ltd",
  industry: "Retail",
  size: "11-50",
  location: "Nairobi",
  website: "https://otieno.example.com",
  description: "Hardware across Nairobi.",
};

async function loggedIn(email: string, store = createMemoryStore()) {
  const api = createApi(createMockFetch(store));
  await api.login({ email, password: DEMO_PASSWORD });
  return { api, store };
}

async function newEmployer() {
  const store = createMemoryStore();
  const api = createApi(createMockFetch(store));
  await api.signup({
    email: "new@example.com",
    password: "a-long-password",
    full_name: "New Employer",
    phone: "254712345678",
    role: "employer",
  });
  return { api, store };
}

describe("client: company profile", () => {
  it("GETs and PUTs /employers/me, with the CSRF token on the PUT only", async () => {
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ok({ user: {}, csrf_token: "tok" }))
      .mockResolvedValueOnce(ok(full))
      .mockResolvedValueOnce(ok(full));
    const api = createApi(fetchMock);
    await api.me();
    await api.getCompanyProfile();
    await api.saveCompanyProfile(full);
    const [, get, put] = fetchMock.mock.calls;
    expect(get[0]).toBe("/api/employers/me");
    expect(get[1].method).toBe("GET");
    expect(new Headers(get[1].headers).has("X-CSRF-Token")).toBe(false);
    expect(put[0]).toBe("/api/employers/me");
    expect(put[1].method).toBe("PUT");
    expect(new Headers(put[1].headers).get("X-CSRF-Token")).toBe("tok");
    expect(JSON.parse(put[1].body)).toEqual(full);
  });
});

describe("mock: /employers/me follows the contract", () => {
  it("the demo employer starts with only the company name; a new employer starts empty", async () => {
    const { api } = await loggedIn("employer@lily.test");
    expect(await api.getCompanyProfile()).toEqual({
      company_name: "Otieno Traders",
      industry: "",
      size: "",
      location: "",
      website: "",
      description: "",
    });
    const fresh = await newEmployer();
    expect(await fresh.api.getCompanyProfile()).toEqual({
      company_name: "",
      industry: "",
      size: "",
      location: "",
      website: "",
      description: "",
    });
  });

  it("a pending employer can read and save their company profile", async () => {
    const { api } = await newEmployer();
    const saved = await api.saveCompanyProfile(full);
    expect(saved).toEqual(full);
    expect(await api.getCompanyProfile()).toEqual(full);
  });

  it("PUT replaces the whole profile, trims text, and keeps it in the store", async () => {
    const { api, store } = await loggedIn("employer@lily.test");
    const saved = await api.saveCompanyProfile({ ...full, company_name: "  Spaced  " });
    expect(saved.company_name).toBe("Spaced");
    // A second PUT with fewer fields empties the rest (replace, not merge).
    const replaced = await api.saveCompanyProfile({ company_name: "Only" } as CompanyProfile);
    expect(replaced).toEqual({ ...full, company_name: "Only", industry: "", size: "", location: "", website: "", description: "" });
    expect(Object.values(store.loadCompanies())).toHaveLength(1);
  });

  it("each employer only ever sees their own profile", async () => {
    const store = createMemoryStore();
    const demo = await loggedIn("employer@lily.test", store);
    await demo.api.saveCompanyProfile(full);
    const other = createApi(createMockFetch(store));
    await other.signup({ email: "x@example.com", password: "a-long-password", full_name: "X", phone: "254700000000", role: "employer" });
    expect((await other.getCompanyProfile()).company_name).toBe("");
  });

  it("422 for a long field, a bad website and unknown fields, with the field names", async () => {
    const { api } = await loggedIn("employer@lily.test");
    await expect(
      api.saveCompanyProfile({ ...full, company_name: "a".repeat(201), website: "nope" }),
    ).rejects.toMatchObject({
      status: 422,
      code: "validation_error",
      fields: { company_name: "Use 200 characters or fewer.", website: "Enter a valid web address starting with http:// or https://." },
    });
    await expect(
      api.saveCompanyProfile({ ...full, email: "a@b.co", role: "admin" } as unknown as CompanyProfile),
    ).rejects.toMatchObject({ status: 422, fields: { email: expect.any(String), role: expect.any(String) } });
    await expect(api.saveCompanyProfile({ ...full, description: "a".repeat(5001) })).rejects.toMatchObject({
      fields: { description: "Use 5000 characters or fewer." },
    });
    // The limits are on the edge, not past it.
    await expect(api.saveCompanyProfile({ ...full, description: "a".repeat(5000), size: "a".repeat(50) })).resolves.toBeTruthy();
  });

  it("seekers and admins get 403, and signed-out callers 401", async () => {
    const seeker = await loggedIn("seeker@lily.test");
    await expect(seeker.api.getCompanyProfile()).rejects.toMatchObject({ status: 403, code: "forbidden" });
    await expect(seeker.api.saveCompanyProfile(full)).rejects.toMatchObject({ status: 403 });
    const admin = await loggedIn("admin@lily.test");
    await expect(admin.api.getCompanyProfile()).rejects.toMatchObject({ status: 403 });
    const anon = createApi(createMockFetch(createMemoryStore()));
    await expect(anon.getCompanyProfile()).rejects.toMatchObject({ status: 401, code: "unauthenticated" });
  });
});
