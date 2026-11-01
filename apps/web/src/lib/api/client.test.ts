import { describe, expect, it, vi } from "vitest";
import { ApiError, createApi } from "./client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "./mock";

const user = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "a@b.co",
  full_name: "Test Person",
  phone: "254712345678",
  role: "seeker",
  email_verified: false,
  approval_status: null,
};

function reply(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status });
}

describe("client in live mode", () => {
  it("sends the CSRF token on writes and not on reads", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(reply(200, { user, csrf_token: "tok-1" })) // me
      .mockResolvedValueOnce(reply(204)); // logout
    const api = createApi(fetchMock);

    await api.me();
    await api.logout();

    const [meCall, logoutCall] = fetchMock.mock.calls;
    expect(meCall[0]).toBe("/api/auth/me");
    expect(meCall[1].headers["X-CSRF-Token"]).toBeUndefined();
    expect(logoutCall[1].method).toBe("POST");
    expect(logoutCall[1].headers["X-CSRF-Token"]).toBe("tok-1");
    expect(logoutCall[1].credentials).toBe("same-origin");
  });

  it("sends the signup body as JSON", async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply(201, { user, csrf_token: "t" }));
    const api = createApi(fetchMock);
    const input = {
      email: "a@b.co",
      password: "long-enough-1",
      full_name: "Test Person",
      phone: "254712345678",
      role: "seeker" as const,
    };
    await api.signup(input);
    expect(fetchMock.mock.calls[0][1].body).toBe(JSON.stringify(input));
    expect(fetchMock.mock.calls[0][1].headers["Content-Type"]).toBe("application/json");
  });

  it("turns the error shape into an ApiError with field messages", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      reply(422, {
        error: {
          code: "validation_error",
          message: "Please fix the highlighted fields.",
          fields: { email: "Enter a valid email address." },
        },
      }),
    );
    const api = createApi(fetchMock);
    const error = await api.login({ email: "x", password: "y" }).catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(422);
    expect(error.code).toBe("validation_error");
    expect(error.fields).toEqual({ email: "Enter a valid email address." });
  });

  it("reports an unreachable server as a network error", async () => {
    const api = createApi(vi.fn().mockRejectedValue(new TypeError("failed")));
    await expect(api.me()).rejects.toMatchObject({ code: "network_error", status: 0 });
  });

  it("copes with an error page that is not JSON", async () => {
    const api = createApi(vi.fn().mockResolvedValue(new Response("<html>Bad gateway</html>", { status: 502 })));
    await expect(api.me()).rejects.toMatchObject({ code: "network_error", status: 502 });
  });

  it("leaves a 401 on the auth calls to the form instead of redirecting", async () => {
    const onUnauthenticated = vi.fn();
    const unauth = { error: { code: "unauthenticated", message: "No." } };
    const api = createApi(vi.fn().mockResolvedValue(reply(401, unauth)));
    api.setErrorHandlers({ onUnauthenticated });
    await api.login({ email: "a@b.co", password: "wrong" }).catch(() => {});
    await api.me().catch(() => {});
    expect(onUnauthenticated).not.toHaveBeenCalled();
  });
});

describe("client in mock mode", () => {
  function setup() {
    return createApi(createMockFetch(createMemoryStore()));
  }
  const signupInput = {
    email: "new@person.co",
    password: "long-enough-1",
    full_name: "New Person",
    phone: "254701234567",
    role: "seeker" as const,
  };

  it("signs up, keeps the session for /me, and logs out", async () => {
    const api = setup();
    const created = await api.signup(signupInput);
    expect(created.user.role).toBe("seeker");
    expect(created.user.approval_status).toBeNull();
    expect(created.user).not.toHaveProperty("password");

    const again = await api.me();
    expect(again.user.email).toBe("new@person.co");

    await api.logout();
    await expect(api.me()).rejects.toMatchObject({ status: 401, code: "unauthenticated" });
  });

  it("starts employers as pending", async () => {
    const api = setup();
    const { user: created } = await api.signup({ ...signupInput, role: "employer" });
    expect(created.approval_status).toBe("pending");
  });

  it("answers 422 with field messages", async () => {
    const api = setup();
    const error = await api.signup({ ...signupInput, password: "short", phone: "123" }).catch((e) => e);
    expect(error.status).toBe(422);
    expect(error.code).toBe("validation_error");
    expect(Object.keys(error.fields).sort()).toEqual(["password", "phone"]);
  });

  it("answers 409 when the email is taken", async () => {
    const api = setup();
    await expect(api.signup({ ...signupInput, email: "seeker@lily.test" })).rejects.toMatchObject({
      status: 409,
      code: "conflict",
      fields: { email: expect.any(String) },
    });
  });

  it("logs in a demo account and rejects a wrong password with 401", async () => {
    const api = setup();
    await expect(api.login({ email: "admin@lily.test", password: "nope" })).rejects.toMatchObject({
      status: 401,
    });
    const { user: admin } = await api.login({ email: "admin@lily.test", password: DEMO_PASSWORD });
    expect(admin.role).toBe("admin");
  });

  it("refuses a write without the CSRF token", async () => {
    const fetchLike = createMockFetch(createMemoryStore());
    const api = createApi(fetchLike);
    await api.login({ email: "seeker@lily.test", password: DEMO_PASSWORD });
    const response = await fetchLike("/api/auth/logout", { method: "POST" });
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe("forbidden");
  });
});
