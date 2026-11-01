import { describe, expect, it, vi } from "vitest";
import { createApi } from "./client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD, mockCompleteness } from "./mock";
import type { SeekerProfileInput } from "./types";

const fullProfile: SeekerProfileInput = {
  headline: "Electrician",
  summary: "Five years of wiring homes.",
  location: "Nairobi",
  expected_salary: 60000,
  availability: "1_month",
  skills: [{ name: "Wiring", years: 5 }],
  experience: [
    { company: "Bright Ltd", title: "Electrician", start: "2020-01-01", end: null, description: "Homes." },
  ],
  education: [{ school: "Kenya Poly", qualification: "Diploma", start: "2015-01-01", end: "2017-12-01" }],
};

async function seekerApi() {
  const api = createApi(createMockFetch(createMemoryStore()));
  await api.login({ email: "seeker@lily.test", password: DEMO_PASSWORD });
  return api;
}

describe("client: seeker profile", () => {
  it("GETs and PUTs /seekers/me, sending the CSRF token on the PUT only", async () => {
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ok({ user: {}, csrf_token: "tok" }))
      .mockResolvedValueOnce(ok({ ...fullProfile, completeness: 90 }))
      .mockResolvedValueOnce(ok({ ...fullProfile, completeness: 90 }));
    const api = createApi(fetchMock);
    await api.me();
    await api.getSeekerProfile();
    await api.saveSeekerProfile(fullProfile);

    const [, get, put] = fetchMock.mock.calls;
    expect(get[0]).toBe("/api/seekers/me");
    expect(get[1].method).toBe("GET");
    expect(get[1].headers["X-CSRF-Token"]).toBeUndefined();
    expect(put[1].method).toBe("PUT");
    expect(put[1].headers["X-CSRF-Token"]).toBe("tok");
    expect(JSON.parse(put[1].body)).toEqual(fullProfile);
  });
});

describe("mock: seeker profile", () => {
  it("returns an empty profile for a new seeker", async () => {
    const api = await seekerApi();
    const profile = await api.getSeekerProfile();
    expect(profile.skills).toEqual([]);
    expect(profile.completeness).toBe(5);
  });

  it("saves the whole profile, returns it with a server-made completeness, and reads it back", async () => {
    const api = await seekerApi();
    const saved = await api.saveSeekerProfile(fullProfile);
    expect(saved.completeness).toBe(100);
    expect(saved.skills).toEqual([{ name: "Wiring", years: 5 }]);
    await expect(api.getSeekerProfile()).resolves.toEqual(saved);
  });

  it("ignores a completeness sent by the client", async () => {
    const api = await seekerApi();
    const sneaky = { ...fullProfile, completeness: 100, headline: "", summary: "", location: "" };
    const saved = await api.saveSeekerProfile(sneaky as SeekerProfileInput);
    expect(saved.completeness).toBe(mockCompleteness({ ...fullProfile, headline: "", summary: "", location: "" }));
    expect(saved.completeness).toBeLessThan(100);
  });

  it("replaces the whole profile on each save", async () => {
    const api = await seekerApi();
    await api.saveSeekerProfile(fullProfile);
    const second = await api.saveSeekerProfile({ ...fullProfile, skills: [], expected_salary: null });
    expect(second.skills).toEqual([]);
    expect(second.expected_salary).toBeNull();
  });

  it("only lets seekers in", async () => {
    const api = createApi(createMockFetch(createMemoryStore()));
    await expect(api.getSeekerProfile()).rejects.toMatchObject({ status: 401 });
    await api.login({ email: "admin@lily.test", password: DEMO_PASSWORD });
    await expect(api.getSeekerProfile()).rejects.toMatchObject({ status: 403, code: "forbidden" });
    await expect(api.saveSeekerProfile(fullProfile)).rejects.toMatchObject({ status: 403 });
  });

  it("enforces the limits of 30 skills, 20 jobs and 10 schools", async () => {
    const api = await seekerApi();
    const error = await api
      .saveSeekerProfile({
        ...fullProfile,
        skills: Array.from({ length: 31 }, (_, i) => ({ name: `s${i}`, years: 1 })),
        experience: Array.from({ length: 21 }, () => fullProfile.experience[0]),
        education: Array.from({ length: 11 }, () => fullProfile.education[0]),
      })
      .catch((e) => e);
    expect(error.status).toBe(422);
    expect(Object.keys(error.fields).sort()).toEqual(["education", "experience", "skills"]);
  });

  it("puts row errors under keys like skills.0.name", async () => {
    const api = await seekerApi();
    const error = await api
      .saveSeekerProfile({
        ...fullProfile,
        skills: [{ name: " ", years: 3 }],
        experience: [{ company: "A", title: "B", start: "2020-05-01", end: "2020-01-01", description: "" }],
      })
      .catch((e) => e);
    expect(error.fields).toMatchObject({
      "skills.0.name": expect.any(String),
      "experience.0.end": expect.any(String),
    });
  });

  it("refuses a write without the CSRF token", async () => {
    const fetchLike = createMockFetch(createMemoryStore());
    const api = createApi(fetchLike);
    await api.login({ email: "seeker@lily.test", password: DEMO_PASSWORD });
    const response = await fetchLike("/api/seekers/me", { method: "PUT", body: JSON.stringify(fullProfile) });
    expect(response.status).toBe(403);
  });
});
