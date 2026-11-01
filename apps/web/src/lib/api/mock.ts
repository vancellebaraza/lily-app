import type { ErrorBody, Role, User } from "./types";
import type { FetchLike } from "./client";

/**
 * A stand-in for the backend that follows the contract: same paths, statuses and error shapes.
 * It is only used when NEXT_PUBLIC_API_MODE is "mock". The accounts below are fake.
 */

type StoredUser = User & { password: string };

/** Where the fake accounts and the fake session cookie live. Tests pass an in-memory one. */
export type MockStore = {
  loadUsers(): StoredUser[] | null;
  saveUsers(users: StoredUser[]): void;
  getSession(): string | null;
  setSession(userId: string | null): void;
};

export const DEMO_PASSWORD = "lily-demo-1234";

const SEED: StoredUser[] = [
  seed("00000000-0000-4000-8000-000000000001", "seeker@lily.test", "Wanjiru Kamau", "254712345678", "seeker", null),
  seed("00000000-0000-4000-8000-000000000002", "employer@lily.test", "Otieno Traders", "254723456789", "employer", "approved"),
  seed("00000000-0000-4000-8000-000000000003", "admin@lily.test", "Lily Admin", "254734567890", "admin", null),
];

function seed(
  id: string,
  email: string,
  full_name: string,
  phone: string,
  role: Role,
  approval_status: User["approval_status"],
): StoredUser {
  return { id, email, full_name, phone, role, email_verified: true, approval_status, password: DEMO_PASSWORD };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function fail(status: number, code: string, message: string, fields?: Record<string, string>): Response {
  const body: ErrorBody = { error: { code, message, ...(fields ? { fields } : {}) } };
  return json(status, body);
}

const csrfFor = (userId: string) => `mock-csrf-${userId}`;
function publicUser(stored: StoredUser): User {
  return {
    id: stored.id,
    email: stored.email,
    full_name: stored.full_name,
    phone: stored.phone,
    role: stored.role,
    email_verified: stored.email_verified,
    approval_status: stored.approval_status,
  };
}

export const MOCK_TOKEN_PREFIX = "mock-";
const RESET_LIMIT_PER_HOUR = 3;
const HOUR_MS = 60 * 60 * 1000;
const BAD_TOKEN = "This link is invalid or has expired.";

export function createMockFetch(store: MockStore, now: () => number = Date.now): FetchLike {
  const users = () => store.loadUsers() ?? SEED;
  const resetAsks = new Map<string, number[]>();

  function currentUser(): StoredUser | null {
    const id = store.getSession();
    return users().find((user) => user.id === id) ?? null;
  }

  function signup(input: Record<string, unknown>): Response {
    const fields: Record<string, string> = {};
    const email = String(input.email ?? "").trim().toLowerCase();
    const fullName = String(input.full_name ?? "").trim();
    const phone = String(input.phone ?? "");
    const password = String(input.password ?? "");
    const role = input.role;

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fields.email = "Enter a valid email address.";
    if (!fullName) fields.full_name = "Enter your full name.";
    if (!/^254[17]\d{8}$/.test(phone)) fields.phone = "Enter a valid Kenyan phone number.";
    if (password.length < 10) fields.password = "Use at least 10 characters.";
    if (role !== "seeker" && role !== "employer") fields.role = "Choose seeker or employer.";
    if (Object.keys(fields).length > 0) {
      return fail(422, "validation_error", "Please fix the highlighted fields.", fields);
    }

    const all = users();
    if (all.some((user) => user.email === email)) {
      return fail(409, "conflict", "An account with this email already exists.", {
        email: "An account with this email already exists.",
      });
    }

    const created: StoredUser = {
      id: crypto.randomUUID(),
      email,
      full_name: fullName,
      phone,
      role: role as "seeker" | "employer",
      email_verified: false,
      approval_status: role === "employer" ? "pending" : null,
      password,
    };
    store.saveUsers([...all, created]);
    store.setSession(created.id);
    return json(201, { user: publicUser(created), csrf_token: csrfFor(created.id) });
  }

  function login(input: Record<string, unknown>): Response {
    const email = String(input.email ?? "").trim().toLowerCase();
    const found = users().find((user) => user.email === email);
    if (!found || found.password !== input.password) {
      return fail(401, "unauthenticated", "Invalid email or password.");
    }
    store.setSession(found.id);
    return json(200, { user: publicUser(found), csrf_token: csrfFor(found.id) });
  }

  function verifyEmail(input: Record<string, unknown>): Response {
    const token = String(input.token ?? "");
    if (!token.startsWith(MOCK_TOKEN_PREFIX)) {
      return fail(422, "validation_error", BAD_TOKEN, { token: BAD_TOKEN });
    }
    const signedIn = currentUser();
    if (signedIn) {
      store.saveUsers(
        users().map((user) => (user.id === signedIn.id ? { ...user, email_verified: true } : user)),
      );
    }
    return json(200, { status: "verified" });
  }

  function resetRequest(input: Record<string, unknown>): Response {
    const email = String(input.email ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return fail(422, "validation_error", "Enter a valid email address.", {
        email: "Enter a valid email address.",
      });
    }
    const recent = (resetAsks.get(email) ?? []).filter((time) => now() - time < HOUR_MS);
    if (recent.length >= RESET_LIMIT_PER_HOUR) {
      return fail(429, "rate_limited", "Too many requests. Try again later.");
    }
    resetAsks.set(email, [...recent, now()]);
    // Same answer whether or not the account exists.
    return json(202, { status: "accepted" });
  }

  function resetPassword(input: Record<string, unknown>): Response {
    const token = String(input.token ?? "");
    const newPassword = String(input.new_password ?? "");
    if (!token.startsWith(MOCK_TOKEN_PREFIX)) {
      return fail(422, "validation_error", BAD_TOKEN, { token: BAD_TOKEN });
    }
    if (newPassword.length < 10) {
      return fail(422, "validation_error", "Use at least 10 characters.", {
        new_password: "Use at least 10 characters.",
      });
    }
    // "mock-someone@example.com" changes that account's password. Any other mock- token just succeeds.
    const email = token.slice(MOCK_TOKEN_PREFIX.length).toLowerCase();
    const all = users();
    if (all.some((user) => user.email === email)) {
      store.saveUsers(all.map((user) => (user.email === email ? { ...user, password: newPassword } : user)));
    }
    store.setSession(null); // A reset signs the person out everywhere.
    return json(200, { status: "password_changed" });
  }

  return async (input, init = {}) => {
    const method = (init.method ?? "GET").toUpperCase();
    const path = input.replace(/^\/api/, "");
    const headers = new Headers(init.headers);
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};

    if (method === "POST" && path === "/auth/signup") return signup(body);
    if (method === "POST" && path === "/auth/login") return login(body);
    if (method === "POST" && path === "/auth/verify-email") return verifyEmail(body);
    if (method === "POST" && path === "/auth/reset-request") return resetRequest(body);
    if (method === "POST" && path === "/auth/reset") return resetPassword(body);

    const user = currentUser();
    if (!user) return fail(401, "unauthenticated", "Please log in to continue.");

    if (method !== "GET" && headers.get("X-CSRF-Token") !== csrfFor(user.id)) {
      return fail(403, "forbidden", "Your session check failed. Refresh the page and try again.");
    }

    if (method === "GET" && path === "/auth/me") {
      return json(200, { user: publicUser(user), csrf_token: csrfFor(user.id) });
    }
    if (method === "POST" && path === "/auth/logout") {
      store.setSession(null);
      return new Response(null, { status: 204 });
    }
    return fail(404, "not_found", "We couldn't find that.");
  };
}

/** In-memory store, used in tests. */
export function createMemoryStore(): MockStore {
  let saved: StoredUser[] | null = null;
  let session: string | null = null;
  return {
    loadUsers: () => saved,
    saveUsers: (next) => {
      saved = next;
    },
    getSession: () => session,
    setSession: (id) => {
      session = id;
    },
  };
}

const COOKIE = "lily_mock_session";
const USERS_KEY = "lily_mock_users";

/** Browser store: accounts in localStorage, the fake session in a cookie. */
export function createBrowserStore(): MockStore {
  return {
    loadUsers() {
      try {
        const raw = window.localStorage.getItem(USERS_KEY);
        return raw ? (JSON.parse(raw) as StoredUser[]) : null;
      } catch {
        return null;
      }
    },
    saveUsers(next) {
      try {
        window.localStorage.setItem(USERS_KEY, JSON.stringify(next));
      } catch {
        /* Storage blocked: the account only lasts for this page. */
      }
    },
    getSession() {
      const match = document.cookie.match(new RegExp(`(?:^|; )${COOKIE}=([^;]*)`));
      return match ? decodeURIComponent(match[1]) : null;
    },
    setSession(userId) {
      document.cookie = userId
        ? `${COOKIE}=${encodeURIComponent(userId)}; path=/; SameSite=Lax`
        : `${COOKIE}=; path=/; max-age=0; SameSite=Lax`;
    },
  };
}
