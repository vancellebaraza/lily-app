import { COMPANY_LIMITS, CV_MAX_BYTES, CV_TYPES, FIELD_LIMITS, PROFILE_LIMITS, REASON_MAX } from "./types";
import type { Approval, CompanyProfile, Decision, ErrorBody, Role, SeekerProfile, SeekerProfileInput, User } from "./types";
import type { FetchLike } from "./client";

/**
 * A stand-in for the backend that follows the contract: same paths, statuses and error shapes.
 * It is only used when NEXT_PUBLIC_API_MODE is "mock". The accounts below are fake.
 */

/**
 * `created_at` and the three approval fields are what the admin screens read. Accounts saved in the
 * browser before they existed have none, and get the defaults in `withDefaults`.
 */
type StoredUser = User & {
  password: string;
  created_at?: string;
  approval_reason?: string | null;
  approval_decided_at?: string | null;
};

/** Where the fake accounts and the fake session cookie live. Tests pass an in-memory one. */
export type MockStore = {
  loadUsers(): StoredUser[] | null;
  saveUsers(users: StoredUser[]): void;
  getSession(): string | null;
  setSession(userId: string | null): void;
  loadProfiles(): Record<string, SeekerProfile>;
  saveProfiles(profiles: Record<string, SeekerProfile>): void;
  loadCompanies(): Record<string, CompanyProfile>;
  saveCompanies(companies: Record<string, CompanyProfile>): void;
};

export const DEMO_PASSWORD = "lily-demo-1234";

const EPOCH = "2026-01-01T00:00:00.000Z";

function seed(
  id: string,
  email: string,
  full_name: string,
  phone: string,
  role: Role,
  approval_status: User["approval_status"],
  created_at = EPOCH,
): StoredUser {
  return {
    id,
    email,
    full_name,
    phone,
    role,
    email_verified: true,
    approval_status,
    password: DEMO_PASSWORD,
    created_at,
    approval_reason: null,
    approval_decided_at: approval_status === "approved" ? "2026-10-21T09:00:00.000Z" : null,
  };
}

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/**
 * The fake accounts. The three demo logins come first. After them: more job seekers, and employers
 * waiting for the admin, so the approval screens have something to show. These are made up.
 */
const SEED: StoredUser[] = [
  seed(uid(1), "seeker@lily.test", "Wanjiru Kamau", "254712345678", "seeker", null, "2026-09-02T08:00:00.000Z"),
  seed(uid(2), "employer@lily.test", "Otieno Traders", "254723456789", "employer", "approved", "2026-10-20T08:00:00.000Z"),
  seed(uid(3), "admin@lily.test", "Lily Admin", "254734567890", "admin", null),
  seed(uid(11), "brian@seekers.lily.test", "Brian Mutua", "254711000011", "seeker", null, "2026-10-11T10:30:00.000Z"),
  seed(uid(12), "faith@seekers.lily.test", "Faith Chebet", "254711000012", "seeker", null, "2026-10-29T14:10:00.000Z"),
  seed(uid(21), "peter@kamau-hardware.lily.test", "Peter Kamau", "254722000021", "employer", "pending", "2026-11-02T07:45:00.000Z"),
  seed(uid(22), "amina@savannah-logistics.lily.test", "Amina Hassan", "254722000022", "employer", "pending", "2026-11-04T12:20:00.000Z"),
  seed(uid(23), "bartholomew@coastal-hospitality.lily.test", "Bartholomew Wekesa-Odhiambo", "254722000023", "employer", "pending", "2026-11-06T16:05:00.000Z"),
  seed(uid(24), "grace@lily-noprofile.test", "Grace Njeri", "254722000024", "employer", "pending", "2026-11-07T09:15:00.000Z"),
  seed(uid(25), "hassan@dukawalla.lily.test", "Hassan Dukawalla", "254722000025", "employer", "rejected", "2026-10-25T11:00:00.000Z"),
];

/** Company details for the seeded employers. Anyone not listed here has an empty profile. */
const SEED_COMPANIES: Record<string, CompanyProfile> = {
  [uid(2)]: { company_name: "Otieno Traders", industry: "", size: "", location: "", website: "", description: "" },
  [uid(21)]: {
    company_name: "Kamau & Sons Hardware",
    industry: "Retail",
    size: "11-50",
    location: "Nakuru",
    website: "https://kamau-hardware.example.com",
    description: "Family hardware and building supplies shop with two branches. We hire shop assistants, drivers and a storekeeper.",
  },
  [uid(22)]: {
    company_name: "Savannah Logistics Ltd",
    industry: "Transport and logistics",
    size: "51-200",
    location: "Mombasa",
    website: "https://savannah-logistics.example.com",
    description: "Cross-border freight between Mombasa, Nairobi and Kampala.\nWe are growing our dispatch and customer care teams.",
  },
  [uid(23)]: {
    company_name: "Nyali Coastal Hospitality and Tourism Services Holdings Limited",
    industry: "Hospitality",
    size: "201-500",
    location: "Nyali, Mombasa County",
    website: "https://www.coastal-hospitality-holdings-group.example.com/careers/recruitment-and-talent-acquisition",
    description: "Four beach hotels and a safari lodge. ".repeat(12).trim(),
  },
  [uid(25)]: { company_name: "Dukawalla Imports", industry: "Wholesale", size: "1-10", location: "Eastleigh", website: "", description: "" },
};

/** A few payments, so the admin home has contact unlocks to count. Only the fields the app reads. */
const MOCK_PAYMENTS = [
  { id: "pay-1", target_type: "unlock", status: "paid" },
  { id: "pay-2", target_type: "unlock", status: "paid" },
  { id: "pay-3", target_type: "unlock", status: "paid" },
  { id: "pay-4", target_type: "unlock", status: "failed" },
  { id: "pay-5", target_type: "course", status: "paid" },
] as const;

function withDefaults(user: StoredUser): StoredUser {
  return {
    ...user,
    created_at: user.created_at ?? EPOCH,
    approval_reason: user.approval_reason ?? null,
    approval_decided_at: user.approval_decided_at ?? null,
  };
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

const EMPTY_COMPANY: CompanyProfile = {
  company_name: "",
  industry: "",
  size: "",
  location: "",
  website: "",
  description: "",
};

const WEBSITE_MESSAGE = "Enter a valid web address starting with http:// or https://.";

function validWebsite(value: string): boolean {
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    return new URL(value).hostname.length > 0;
  } catch {
    return false;
  }
}

/** Same rules as the contract: six strings, trimmed, with limits; unknown fields are refused. */
function checkCompany(body: Record<string, unknown>): Record<string, string> {
  const fields: Record<string, string> = {};
  const keys = Object.keys(EMPTY_COMPANY);
  for (const key of Object.keys(body)) {
    if (!keys.includes(key)) fields[key] = "This field is not allowed.";
  }
  for (const key of keys as (keyof CompanyProfile)[]) {
    const value = body[key];
    if (value === undefined) continue; // A missing field becomes empty.
    if (typeof value !== "string") {
      fields[key] = "This must be text.";
      continue;
    }
    const trimmed = value.trim();
    if (trimmed.length > COMPANY_LIMITS[key]) fields[key] = `Use ${COMPANY_LIMITS[key]} characters or fewer.`;
    else if (key === "website" && trimmed !== "" && !validWebsite(trimmed)) fields.website = WEBSITE_MESSAGE;
  }
  return fields;
}

const EMPTY_PROFILE: SeekerProfileInput = {
  headline: "",
  summary: "",
  location: "",
  expected_salary: null,
  availability: "now",
  skills: [],
  experience: [],
  education: [],
};

/**
 * Same points as the contract: headline 10, summary 15, location 10, expected pay 5, a skill 20,
 * a job 20, education 10, CV 10 (only while a confirmed CV exists).
 */
export function mockCompleteness(p: SeekerProfileInput, hasCv = false): number {
  let score = 0;
  if (p.headline.trim()) score += 10;
  if (p.summary.trim()) score += 15;
  if (p.location.trim()) score += 10;
  if (p.expected_salary != null) score += 5;
  if (p.skills.length > 0) score += 20;
  if (p.experience.length > 0) score += 20;
  if (p.education.length > 0) score += 10;
  if (hasCv) score += 10;
  return score;
}

const isIsoDate = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));

const tooLong = (max: number) => `Use ${max} characters or fewer.`;

function checkProfile(body: Record<string, unknown>): Record<string, string> {
  const fields: Record<string, string> = {};
  const L = FIELD_LIMITS;

  const knownKeys = ["headline", "summary", "location", "expected_salary", "availability", "skills", "experience", "education", "completeness", "cv"];
  for (const key of Object.keys(body)) {
    if (!knownKeys.includes(key)) fields[key] = "This field is not allowed.";
  }

  const text = (key: "headline" | "summary" | "location", max: number) => {
    const value = body[key];
    if (typeof value !== "string") fields[key] = "This is required.";
    else if (value.length > max) fields[key] = tooLong(max);
  };
  text("headline", L.headline);
  text("summary", L.summary);
  text("location", L.location);

  const salary = body.expected_salary;
  if (salary !== null && salary !== undefined) {
    if (!Number.isInteger(salary) || (salary as number) < 0 || (salary as number) > L.salaryMax) {
      fields.expected_salary = "Enter a whole number of shillings from 0 to 10,000,000.";
    }
  }
  if (!["now", "1_month", "3_months"].includes(String(body.availability))) {
    fields.availability = "Choose when you can start.";
  }

  const list = (key: "skills" | "experience" | "education") => {
    const value = body[key];
    if (!Array.isArray(value)) {
      fields[key] = "This must be a list.";
      return [];
    }
    if (value.length > PROFILE_LIMITS[key]) {
      fields[key] = `You can add up to ${PROFILE_LIMITS[key]} here.`;
    }
    return value as Record<string, unknown>[];
  };
  const required = (key: string, value: unknown, max: number, message: string) => {
    const trimmed = String(value ?? "").trim();
    if (!trimmed) fields[key] = message;
    else if (trimmed.length > max) fields[key] = tooLong(max);
  };
  const dates = (key: "experience" | "education", row: Record<string, unknown>, i: number, startRequired: boolean) => {
    const start = row?.start;
    const end = row?.end;
    if (start == null) {
      if (startRequired) fields[`${key}.${i}.start`] = "Enter a start date.";
    } else if (!isIsoDate(start)) fields[`${key}.${i}.start`] = "Enter a valid date.";
    if (end != null) {
      if (!isIsoDate(end)) fields[`${key}.${i}.end`] = "Enter a valid date.";
      else if (isIsoDate(start) && end < start) {
        fields[`${key}.${i}.end`] = "The end date must be after the start.";
      }
    }
  };

  const seen = new Set<string>();
  list("skills").forEach((row, i) => {
    required(`skills.${i}.name`, row?.name, L.skillName, "Enter a skill.");
    const name = String(row?.name ?? "").trim().toLowerCase();
    if (name && seen.has(name)) fields[`skills.${i}.name`] = "You already added this skill.";
    seen.add(name);
    const years = row?.years;
    const validYears =
      typeof years === "number" &&
      years >= 0 &&
      years <= L.yearsMax &&
      Math.abs(years * 10 - Math.round(years * 10)) < 1e-9;
    if (!validYears) fields[`skills.${i}.years`] = "Enter years from 0 to 60, with at most one decimal.";
  });
  list("experience").forEach((row, i) => {
    required(`experience.${i}.company`, row?.company, L.company, "Enter the company.");
    required(`experience.${i}.title`, row?.title, L.title, "Enter the job title.");
    if (String(row?.description ?? "").length > L.description) {
      fields[`experience.${i}.description`] = tooLong(L.description);
    }
    dates("experience", row, i, true);
  });
  list("education").forEach((row, i) => {
    required(`education.${i}.school`, row?.school, L.school, "Enter the school.");
    required(`education.${i}.qualification`, row?.qualification, L.qualification, "Enter the qualification.");
    dates("education", row, i, false);
  });
  return fields;
}

/** Skills by years (highest first) then name; jobs and education newest start first. */
function sortProfile(profile: SeekerProfile): SeekerProfile {
  const newestFirst = <T extends { start?: string | null }>(rows: T[]) =>
    [...rows].sort((x, y) => (y.start ?? "").localeCompare(x.start ?? ""));
  return {
    ...profile,
    skills: [...profile.skills].sort((x, y) => y.years - x.years || x.name.localeCompare(y.name)),
    experience: newestFirst(profile.experience),
    education: newestFirst(profile.education),
  };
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
const RESEND_LIMIT_PER_HOUR = 3;
const HOUR_MS = 60 * 60 * 1000;
const BAD_TOKEN = "This link is invalid or has expired.";

const MOCK_UPLOAD_PREFIX = "mock-upload://cv/";
/** A tiny PDF in /public that the mock "download" opens. It is the only file the mock serves. */
export const MOCK_DOWNLOAD_URL = "/mock/sample-cv.pdf";
const CV_UPLOADS_PER_HOUR = 10;
const CV_TYPE_VALUES: string[] = Object.values(CV_TYPES);

type PendingUpload = {
  userId: string;
  filename: string;
  contentType: string;
  size: number;
  /** Set once the mock "storage" has received a matching PUT. */
  received: { size: number; contentType: string } | null;
};

/** Folders and control characters are dropped. Only a display name. */
function displayName(raw: unknown): string {
  const last = String(raw ?? "").replace(/\\/g, "/").split("/").pop() ?? "";
  return last.replace(/[\u0000-\u001f\u007f]/g, "").trim();
}

/** The mock backend must never run against the real one. */
function assertMockMode() {
  if (process.env.NEXT_PUBLIC_API_MODE === "live") {
    throw new Error("The mock backend cannot be used when NEXT_PUBLIC_API_MODE is live.");
  }
}

export function createMockFetch(store: MockStore, now: () => number = Date.now): FetchLike {
  assertMockMode();
  // Saved accounts first. Seeded accounts the browser has not saved yet are added, so a browser that
  // kept its old accounts still gets the admin demo data.
  const users = () => {
    const saved = store.loadUsers();
    if (!saved) return SEED;
    const known = new Set(saved.map((user) => user.id));
    return [...saved, ...SEED.filter((user) => !known.has(user.id))].map(withDefaults);
  };
  const resetAsks = new Map<string, number[]>();
  const resendAsks = new Map<string, number[]>();
  const cvAsks = new Map<string, number[]>();
  // The fake storage: only what the contract needs to check. File bytes are never kept.
  const pendingUploads = new Map<string, PendingUpload>();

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
      created_at: new Date(now()).toISOString(),
      approval_reason: null,
      approval_decided_at: null,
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

  /** What R2 does with the PUT: refuse it unless the type and exact size match what was asked. */
  function storePut(url: string, headers: Headers, payload: BodyInit | null | undefined): Response {
    const pending = pendingUploads.get(url.slice(MOCK_UPLOAD_PREFIX.length));
    const size = payload instanceof Blob ? payload.size : -1;
    if (!pending || headers.get("Content-Type") !== pending.contentType || size !== pending.size) {
      return new Response(null, { status: 403 });
    }
    pending.received = { size, contentType: pending.contentType };
    return new Response(null, { status: 200 });
  }

  function cvUploadUrl(user: StoredUser, body: Record<string, unknown>): Response {
    const fields: Record<string, string> = {};
    for (const key of Object.keys(body)) {
      if (!["filename", "content_type", "size"].includes(key)) {
        fields[key] = "This field is not allowed.";
      }
    }
    const filename = displayName(body.filename);
    if (!filename) fields.filename = "Give the file a name.";
    else if (filename.length > 200) {
      fields.filename = "The file name is too long (200 characters at most).";
    }
    if (typeof body.content_type !== "string" || !CV_TYPE_VALUES.includes(body.content_type)) {
      fields.content_type = "Only PDF and Word (.docx) files are allowed.";
    }
    const size = body.size;
    if (typeof size !== "number" || !Number.isInteger(size)) fields.size = "Enter the size in bytes.";
    else if (size < 1) fields.size = "The file is empty.";
    else if (size > CV_MAX_BYTES) fields.size = "The file must be 5 MB or smaller.";
    if (Object.keys(fields).length > 0) {
      return fail(422, "validation_error", "Please fix the highlighted fields.", fields);
    }

    const recent = (cvAsks.get(user.id) ?? []).filter((time) => now() - time < HOUR_MS);
    if (recent.length >= CV_UPLOADS_PER_HOUR) {
      return fail(429, "rate_limited", "Too many attempts. Try again later.");
    }
    cvAsks.set(user.id, [...recent, now()]);

    // A new link replaces any earlier unconfirmed upload.
    for (const [id, item] of pendingUploads) if (item.userId === user.id) pendingUploads.delete(id);
    const id = crypto.randomUUID();
    pendingUploads.set(id, {
      userId: user.id,
      filename,
      contentType: body.content_type as string,
      size: size as number,
      received: null,
    });
    return json(200, {
      upload_url: `${MOCK_UPLOAD_PREFIX}${id}`,
      method: "PUT",
      headers: { "Content-Type": body.content_type },
      expires_in: 600,
    });
  }

  function cvConfirm(user: StoredUser): Response {
    const entry = [...pendingUploads].find(([, item]) => item.userId === user.id);
    if (!entry) {
      return fail(422, "validation_error", "Please fix the highlighted fields.", {
        file: "There is no upload waiting. Choose your file again.",
      });
    }
    const [id, pending] = entry;
    if (!pending.received) {
      return fail(422, "validation_error", "Please fix the highlighted fields.", {
        file: "We could not find your file yet. Upload it and try again.",
      });
    }
    pendingUploads.delete(id);
    const profiles = store.loadProfiles();
    const current = profiles[user.id] ?? { ...EMPTY_PROFILE, completeness: 0, cv: null };
    const next: SeekerProfile = {
      ...current,
      cv: {
        filename: pending.filename,
        size: pending.received.size,
        uploaded_at: new Date(now()).toISOString(),
      },
    };
    next.completeness = mockCompleteness(next, true);
    store.saveProfiles({ ...profiles, [user.id]: next });
    return json(200, next);
  }

  function cvDelete(user: StoredUser): Response {
    for (const [id, item] of pendingUploads) if (item.userId === user.id) pendingUploads.delete(id);
    const profiles = store.loadProfiles();
    const current = profiles[user.id];
    if (current?.cv) {
      const next: SeekerProfile = { ...current, cv: null };
      next.completeness = mockCompleteness(next, false);
      store.saveProfiles({ ...profiles, [user.id]: next });
    }
    return new Response(null, { status: 204 });
  }

  const companyOf = (userId: string): CompanyProfile =>
    store.loadCompanies()[userId] ?? SEED_COMPANIES[userId] ?? EMPTY_COMPANY;

  function approvalOf(user: StoredUser): Approval {
    return {
      user_id: user.id,
      full_name: user.full_name,
      email: user.email,
      phone: user.phone,
      status: (user.approval_status ?? "pending") as Decision,
      company: companyOf(user.id),
      created_at: user.created_at ?? EPOCH,
      decided_at: user.approval_decided_at ?? null,
      reason: user.approval_reason ?? null,
    };
  }

  /** limit 1 to 100 (default 20) and an opaque cursor (here: how many rows to skip). */
  function paged<T>(rows: T[], query: URLSearchParams): Response {
    const limit = query.has("limit") ? Number(query.get("limit")) : 20;
    const cursor = query.get("cursor");
    const skip = cursor === null ? 0 : Number(cursor);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      return fail(422, "validation_error", "Some fields are invalid.", { limit: "Use a number from 1 to 100." });
    }
    if (!Number.isInteger(skip) || skip < 0) {
      return fail(422, "validation_error", "Some fields are invalid.", { cursor: "This cursor is not valid." });
    }
    const items = rows.slice(skip, skip + limit);
    return json(200, { items, next_cursor: skip + limit < rows.length ? String(skip + limit) : null });
  }

  /** Same order as the contract: waiting is oldest signup first, decided is newest decision first. */
  function listApprovals(query: URLSearchParams): Response {
    const status = query.get("status") ?? "pending";
    if (!["pending", "approved", "rejected"].includes(status)) {
      return fail(422, "validation_error", "Some fields are invalid.", { status: "Use pending, approved or rejected." });
    }
    const rows = users()
      .filter((user) => user.role === "employer" && user.approval_status === status)
      .map(approvalOf)
      .sort((a, b) =>
        status === "pending"
          ? a.created_at.localeCompare(b.created_at) || a.user_id.localeCompare(b.user_id)
          : (b.decided_at ?? "").localeCompare(a.decided_at ?? "") || b.user_id.localeCompare(a.user_id),
      );
    return paged(rows, query);
  }

  function decide(userId: string, to: "approved" | "rejected", body: Record<string, unknown>): Response {
    const target = users().find((user) => user.id === userId && user.role === "employer");
    if (!target) return fail(404, "not_found", "We couldn't find that employer.");

    const fields: Record<string, string> = {};
    for (const key of Object.keys(body)) if (key !== "reason") fields[key] = "This field is not allowed.";
    const raw = body.reason;
    if (raw !== undefined && typeof raw !== "string") fields.reason = "This must be text.";
    const reason = typeof raw === "string" ? raw.trim() : "";
    if (reason.length > REASON_MAX) fields.reason = `Use ${REASON_MAX} characters or fewer.`;
    else if (to === "rejected" && !reason) fields.reason = "Give a reason, up to 500 characters.";
    if (Object.keys(fields).length > 0) {
      return fail(422, "validation_error", "Some fields are invalid.", fields);
    }
    if (target.approval_status === to) {
      return fail(409, "conflict", `This employer is already ${to}.`);
    }

    const changed: StoredUser = {
      ...target,
      approval_status: to,
      approval_reason: reason || null,
      approval_decided_at: new Date(now()).toISOString(),
    };
    store.saveUsers(users().map((user) => (user.id === userId ? changed : user)));
    return json(200, approvalOf(changed));
  }

  function admin(method: string, path: string, query: URLSearchParams, body: Record<string, unknown>): Response | null {
    if (method === "GET" && path === "/admin/approvals") return listApprovals(query);
    const decision = path.match(/^\/admin\/approvals\/([^/]+)\/(approve|reject)$/);
    if (method === "POST" && decision) {
      return decide(decodeURIComponent(decision[1]), decision[2] === "approve" ? "approved" : "rejected", body);
    }
    if (method === "GET" && path === "/admin/payments") {
      const status = query.get("status");
      return paged(MOCK_PAYMENTS.filter((payment) => !status || payment.status === status), query);
    }
    // ASSUMED shape, not in the contract: users with their signup date, newest first.
    if (method === "GET" && path === "/admin/users") {
      const role = query.get("role");
      const rows = users()
        .filter((user) => user.role !== "admin" && (!role || user.role === role))
        .map((user) => ({ id: user.id, full_name: user.full_name, role: user.role, created_at: user.created_at ?? EPOCH }))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      return paged(rows, query);
    }
    return null;
  }

  return async (input, init = {}) => {
    const method = (init.method ?? "GET").toUpperCase();
    const [path, queryString = ""] = input.replace(/^\/api/, "").split("?");
    const query = new URLSearchParams(queryString);
    const headers = new Headers(init.headers);
    const body =
      typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};

    // The fake storage takes the PUT itself. Like the real one it has no cookie and no CSRF.
    if (method === "PUT" && input.startsWith(MOCK_UPLOAD_PREFIX)) {
      return storePut(input, headers, init.body);
    }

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

    if (path.startsWith("/admin/")) {
      if (user.role !== "admin") return fail(403, "forbidden", "Only admins can use this.");
      const answer = admin(method, path, query, body);
      if (answer) return answer;
    }

    if (method === "POST" && path === "/auth/resend-verification") {
      // 3 per hour per user. The answer never says whether the email was already verified.
      const recent = (resendAsks.get(user.id) ?? []).filter((time) => now() - time < HOUR_MS);
      if (recent.length >= RESEND_LIMIT_PER_HOUR) {
        return fail(429, "rate_limited", "Too many attempts. Try again later.");
      }
      resendAsks.set(user.id, [...recent, now()]);
      return json(202, { status: "accepted" });
    }

    if (path.startsWith("/seekers/me/cv")) {
      if (user.role !== "seeker") return fail(403, "forbidden", "Only job seekers can use this.");
      if (method === "POST" && path === "/seekers/me/cv/upload-url") return cvUploadUrl(user, body);
      if (method === "POST" && path === "/seekers/me/cv/confirm") return cvConfirm(user);
      if (method === "GET" && path === "/seekers/me/cv/download-url") {
        const cv = store.loadProfiles()[user.id]?.cv;
        if (!cv) return fail(404, "not_found", "You have not uploaded a CV.");
        return json(200, { download_url: MOCK_DOWNLOAD_URL, expires_in: 300 });
      }
      if (method === "DELETE" && path === "/seekers/me/cv") return cvDelete(user);
    }

    if (path === "/employers/me") {
      // Any approval status: a pending employer can fill the profile in while waiting.
      if (user.role !== "employer") return fail(403, "forbidden", "Only employers can use this.");
      const companies = store.loadCompanies();
      if (method === "GET") {
        const saved = companies[user.id];
        if (saved) return json(200, saved);
        // The demo employer starts with only the company name, so progress is visible.
        return json(200, SEED_COMPANIES[user.id] ?? EMPTY_COMPANY);
      }
      if (method === "PUT") {
        const fields = checkCompany(body);
        if (Object.keys(fields).length > 0) {
          return fail(422, "validation_error", "Please fix the highlighted fields.", fields);
        }
        const saved: CompanyProfile = { ...EMPTY_COMPANY };
        for (const key of Object.keys(EMPTY_COMPANY) as (keyof CompanyProfile)[]) {
          const value = body[key];
          saved[key] = typeof value === "string" ? value.trim() : "";
        }
        store.saveCompanies({ ...companies, [user.id]: saved });
        return json(200, saved);
      }
    }

    if (path === "/seekers/me") {
      if (user.role !== "seeker") {
        return fail(403, "forbidden", "Only job seekers can use this.");
      }
      const profiles = store.loadProfiles();
      if (method === "GET") {
        const saved = profiles[user.id];
        // Profiles saved before the CV existed have no `cv` key.
        if (saved) return json(200, { ...saved, cv: saved.cv ?? null });
        return json(200, { ...EMPTY_PROFILE, completeness: 0, cv: null });
      }
      if (method === "PUT") {
        const fields = checkProfile(body);
        if (Object.keys(fields).length > 0) {
          return fail(422, "validation_error", "Please fix the highlighted fields.", fields);
        }
        // Keep only the contract keys. Completeness is read only and always worked out here.
        const input = body as unknown as SeekerProfileInput;
        const built: SeekerProfile = {
          headline: input.headline.trim(),
          summary: input.summary.trim(),
          location: input.location.trim(),
          expected_salary: input.expected_salary ?? null,
          availability: input.availability,
          skills: input.skills.map((skill) => ({ name: skill.name.trim().toLowerCase(), years: skill.years })),
          experience: input.experience.map((job) => ({
            company: job.company.trim(),
            title: job.title.trim(),
            start: job.start,
            end: job.end ?? null,
            description: job.description ?? "",
          })),
          education: input.education.map((item) => ({
            school: item.school.trim(),
            qualification: item.qualification.trim(),
            start: item.start ?? null,
            end: item.end ?? null,
          })),
          completeness: 0,
          // Neither completeness nor cv can be set here: the CV only changes through the CV calls.
          cv: profiles[user.id]?.cv ?? null,
        };
        built.completeness = mockCompleteness(built, built.cv !== null);
        const saved = sortProfile(built);
        store.saveProfiles({ ...profiles, [user.id]: saved });
        return json(200, saved);
      }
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
  let profiles: Record<string, SeekerProfile> = {};
  let companies: Record<string, CompanyProfile> = {};
  return {
    loadCompanies: () => companies,
    saveCompanies: (next) => {
      companies = next;
    },
    loadProfiles: () => profiles,
    saveProfiles: (next) => {
      profiles = next;
    },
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
const PROFILES_KEY = "lily_mock_profiles";
const COMPANIES_KEY = "lily_mock_companies";

/** Browser store: accounts in localStorage, the fake session in a cookie. */
export function createBrowserStore(): MockStore {
  assertMockMode();
  return {
    // The pretend server database again: company profiles survive a reload in mock mode.
    loadCompanies() {
      try {
        const raw = window.localStorage.getItem(COMPANIES_KEY);
        return raw ? (JSON.parse(raw) as Record<string, CompanyProfile>) : {};
      } catch {
        return {};
      }
    },
    saveCompanies(next) {
      try {
        window.localStorage.setItem(COMPANIES_KEY, JSON.stringify(next));
      } catch {
        /* Storage blocked: the company profile only lasts for this page. */
      }
    },
    // This is the pretend server database, so profiles survive a reload in mock mode.
    // The app itself never keeps a profile in browser storage.
    loadProfiles() {
      try {
        const raw = window.localStorage.getItem(PROFILES_KEY);
        return raw ? (JSON.parse(raw) as Record<string, SeekerProfile>) : {};
      } catch {
        return {};
      }
    },
    saveProfiles(next) {
      try {
        window.localStorage.setItem(PROFILES_KEY, JSON.stringify(next));
      } catch {
        /* Storage blocked: the profile only lasts for this page. */
      }
    },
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
