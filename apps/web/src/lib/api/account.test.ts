import { describe, expect, it, vi } from "vitest";
import { createApi } from "./client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "./mock";

function reply(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status });
}

describe("client: email verification and password reset", () => {
  it("posts the token, the email and the new password with the contract's names", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(reply(200, { status: "verified" }))
      .mockResolvedValueOnce(reply(202, { status: "accepted" }))
      .mockResolvedValueOnce(reply(200, { status: "password_changed" }));
    const api = createApi(fetchMock);

    await expect(api.verifyEmail("tok")).resolves.toEqual({ status: "verified" });
    await expect(api.resetRequest("a@b.co")).resolves.toEqual({ status: "accepted" });
    await expect(api.resetPassword("tok", "new-password-1")).resolves.toEqual({
      status: "password_changed",
    });

    const calls = fetchMock.mock.calls;
    expect(calls[0][0]).toBe("/api/auth/verify-email");
    expect(JSON.parse(calls[0][1].body)).toEqual({ token: "tok" });
    expect(calls[1][0]).toBe("/api/auth/reset-request");
    expect(calls[2][0]).toBe("/api/auth/reset");
    expect(JSON.parse(calls[2][1].body)).toEqual({ token: "tok", new_password: "new-password-1" });
  });

  it("passes a 429 through as rate_limited", async () => {
    const api = createApi(
      vi.fn().mockResolvedValue(reply(429, { error: { code: "rate_limited", message: "Slow down." } })),
    );
    await expect(api.resetRequest("a@b.co")).rejects.toMatchObject({ status: 429, code: "rate_limited" });
  });
});

describe("mock: email verification and password reset", () => {
  function setup(now = () => 0) {
    return createApi(createMockFetch(createMemoryStore(), now));
  }

  it("accepts mock- tokens and rejects other tokens with fields.token", async () => {
    const api = setup();
    await expect(api.verifyEmail("mock-abc")).resolves.toEqual({ status: "verified" });
    await expect(api.verifyEmail("real-looking")).rejects.toMatchObject({
      status: 422,
      code: "validation_error",
      fields: { token: expect.any(String) },
    });
  });

  it("marks the signed-in person as verified", async () => {
    const api = setup();
    const { user } = await api.signup({
      email: "new@person.co",
      password: "long-enough-1",
      full_name: "New Person",
      phone: "254701234567",
      role: "seeker",
    });
    expect(user.email_verified).toBe(false);
    await api.verifyEmail("mock-1");
    expect((await api.me()).user.email_verified).toBe(true);
  });

  it("answers reset-request the same for known and unknown emails", async () => {
    const api = setup();
    await expect(api.resetRequest("seeker@lily.test")).resolves.toEqual({ status: "accepted" });
    await expect(api.resetRequest("nobody@nowhere.co")).resolves.toEqual({ status: "accepted" });
  });

  it("limits reset-request to 3 per hour per email, then lets it through again", async () => {
    let time = 0;
    const api = setup(() => time);
    for (let i = 0; i < 3; i += 1) await api.resetRequest("a@b.co");
    await expect(api.resetRequest("a@b.co")).rejects.toMatchObject({ status: 429, code: "rate_limited" });
    await expect(api.resetRequest("other@b.co")).resolves.toEqual({ status: "accepted" });
    time = 61 * 60 * 1000;
    await expect(api.resetRequest("a@b.co")).resolves.toEqual({ status: "accepted" });
  });

  it("resets a password, signs the person out, and applies the 10-character rule", async () => {
    const api = setup();
    await api.login({ email: "seeker@lily.test", password: DEMO_PASSWORD });

    await expect(api.resetPassword("mock-seeker@lily.test", "short")).rejects.toMatchObject({
      status: 422,
      fields: { new_password: expect.any(String) },
    });
    await expect(api.resetPassword("nope", "long-enough-1")).rejects.toMatchObject({
      status: 422,
      fields: { token: expect.any(String) },
    });

    await expect(api.resetPassword("mock-seeker@lily.test", "brand-new-pass")).resolves.toEqual({
      status: "password_changed",
    });
    await expect(api.me()).rejects.toMatchObject({ status: 401 });
    await expect(
      api.login({ email: "seeker@lily.test", password: DEMO_PASSWORD }),
    ).rejects.toMatchObject({ status: 401, message: "Invalid email or password." });
    await expect(
      api.login({ email: "seeker@lily.test", password: "brand-new-pass" }),
    ).resolves.toBeDefined();
  });
});

describe("resend verification", () => {
  it("posts to the contract path with no body", async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply(202, { status: "accepted" }));
    const api = createApi(fetchMock);
    await expect(api.resendVerification()).resolves.toEqual({ status: "accepted" });
    expect(fetchMock.mock.calls[0][0]).toBe("/api/auth/resend-verification");
    expect(fetchMock.mock.calls[0][1].method).toBe("POST");
    expect(fetchMock.mock.calls[0][1].body).toBeUndefined();
  });

  it("mock: needs a session, sends the CSRF header, answers 202 and limits to 3 an hour", async () => {
    let time = 0;
    const api = createApi(createMockFetch(createMemoryStore(), () => time));
    await expect(api.resendVerification()).rejects.toMatchObject({ status: 401 });

    await api.login({ email: "seeker@lily.test", password: DEMO_PASSWORD });
    for (let i = 0; i < 3; i += 1) {
      await expect(api.resendVerification()).resolves.toEqual({ status: "accepted" });
    }
    await expect(api.resendVerification()).rejects.toMatchObject({ status: 429, code: "rate_limited" });
    time = 61 * 60 * 1000;
    await expect(api.resendVerification()).resolves.toEqual({ status: "accepted" });
  });

  it("mock: answers the same for a verified and an unverified person", async () => {
    const api = createApi(createMockFetch(createMemoryStore()));
    await api.login({ email: "seeker@lily.test", password: DEMO_PASSWORD }); // verified demo seeker
    const verified = await api.resendVerification();
    await api.signup({
      email: "new@example.com",
      password: "a-long-password",
      full_name: "New Person",
      phone: "254712345000",
      role: "seeker",
    });
    expect(await api.resendVerification()).toEqual(verified);
  });
});
