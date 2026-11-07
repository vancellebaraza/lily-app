import type {
  AdminPaymentPage,
  AdminUserPage,
  Approval,
  AuthResponse,
  Counted,
  Decision,
  CvDownload,
  CvUploadRequest,
  CvUploadTicket,
  ErrorBody,
  ErrorCode,
  LoginInput,
  SeekerProfile,
  CompanyProfile,
  SeekerProfileInput,
  SignupInput,
  StatusResponse,
} from "./types";

/** Anything shaped like the browser's fetch. Mock mode swaps in its own. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly fields: Record<string, string>;

  constructor(status: number, code: ErrorCode, message: string, fields: Record<string, string> = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export type ErrorHandlers = {
  /** A signed-in request came back 401. */
  onUnauthenticated?: () => void;
  /** A request came back 403 not_approved. */
  onNotApproved?: () => void;
};

/** Auth calls where a 401 or 403 is an answer for the form, not a reason to redirect. */
const OWN_ERROR_PATHS = new Set(["/auth/login", "/auth/signup", "/auth/me", "/auth/logout"]);

/** Pages of 100, at most this many, so a huge list never freezes the screen. 10 x 100 = 1,000 rows. */
export const PAGE_SIZE = 100;
export const MAX_PAGES = 10;

const NETWORK_MESSAGE = "We can't reach Lily right now. Check your connection and try again.";

function readError(status: number, body: unknown): ApiError {
  const error = (body as Partial<ErrorBody> | null)?.error;
  if (error && typeof error.code === "string" && typeof error.message === "string") {
    return new ApiError(status, error.code as ErrorCode, error.message, error.fields ?? {});
  }
  return new ApiError(status, "network_error", "Something went wrong. Please try again.");
}

export function createApi(fetchImpl: FetchLike, baseUrl = "/api") {
  let csrfToken: string | null = null;
  let handlers: ErrorHandlers = {};

  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (method !== "GET" && csrfToken) headers["X-CSRF-Token"] = csrfToken;

    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers,
        credentials: "same-origin",
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiError(0, "network_error", NETWORK_MESSAGE);
    }

    if (response.status === 204) return undefined as T;

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const error = readError(response.status, payload);
      if (!OWN_ERROR_PATHS.has(path)) {
        if (error.code === "unauthenticated") handlers.onUnauthenticated?.();
        if (error.code === "not_approved") handlers.onNotApproved?.();
      }
      throw error;
    }
    return payload as T;
  }

  async function remember(promise: Promise<AuthResponse>): Promise<AuthResponse> {
    const result = await promise;
    csrfToken = result.csrf_token;
    return result;
  }

  /** Reads pages until there is no next one or the cap is reached. */
  async function readPages<T>(
    path: string,
    params: Record<string, string>,
  ): Promise<{ items: T[]; capped: boolean }> {
    const items: T[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const query = new URLSearchParams({ ...params, limit: String(PAGE_SIZE) });
      if (cursor) query.set("cursor", cursor);
      const result: { items: T[]; next_cursor: string | null } = await request("GET", `${path}?${query}`);
      items.push(...result.items);
      cursor = result.next_cursor;
      if (!cursor) return { items, capped: false };
    }
    return { items, capped: true };
  }

  return {
    setErrorHandlers(next: ErrorHandlers) {
      handlers = next;
    },
    signup: (input: SignupInput) => remember(request<AuthResponse>("POST", "/auth/signup", input)),
    login: (input: LoginInput) => remember(request<AuthResponse>("POST", "/auth/login", input)),
    me: () => remember(request<AuthResponse>("GET", "/auth/me")),
    verifyEmail: (token: string) =>
      request<StatusResponse<"verified">>("POST", "/auth/verify-email", { token }),
    /** Always answers 202, whether or not the email was already verified. */
    resendVerification: () =>
      request<StatusResponse<"accepted">>("POST", "/auth/resend-verification"),
    resetRequest: (email: string) =>
      request<StatusResponse<"accepted">>("POST", "/auth/reset-request", { email }),
    resetPassword: (token: string, newPassword: string) =>
      request<StatusResponse<"password_changed">>("POST", "/auth/reset", {
        token,
        new_password: newPassword,
      }),
    /** Any employer, whatever the approval status, can read and fill in their own company profile. */
    getCompanyProfile: () => request<CompanyProfile>("GET", "/employers/me"),
    /** Replaces the whole profile. */
    saveCompanyProfile: (profile: CompanyProfile) => request<CompanyProfile>("PUT", "/employers/me", profile),
    /**
     * Admin: every employer with this status, newest first. The API sends waiting employers oldest
     * first and decided ones by newest decision, so the order is settled here: by signup date for
     * waiting ones, by decision date for the rest.
     */
    async listApprovals(status: Decision): Promise<{ items: Approval[]; capped: boolean }> {
      const { items, capped } = await readPages<Approval>("/admin/approvals", { status });
      const when = (a: Approval) => (status === "pending" ? a.created_at : (a.decided_at ?? a.created_at));
      return { items: items.sort((a, b) => when(b).localeCompare(when(a))), capped };
    },
    /** Admin: approve an employer. The note is optional and clears any older reason when left out. */
    approveEmployer: (userId: string, reason?: string) =>
      request<Approval>("POST", `/admin/approvals/${encodeURIComponent(userId)}/approve`, reason ? { reason } : {}),
    /** Admin: reject an employer. The reason is required (1 to 500 characters). */
    rejectEmployer: (userId: string, reason: string) =>
      request<Approval>("POST", `/admin/approvals/${encodeURIComponent(userId)}/reject`, { reason }),
    /** Admin: how many paid contact unlocks there are, counted from GET /admin/payments?status=paid. */
    async countUnlocks(): Promise<Counted> {
      const { items, capped } = await readPages<AdminPaymentPage["items"][number]>("/admin/payments", { status: "paid" });
      return { count: items.filter((p) => p.target_type === "unlock").length, capped };
    },
    /** Admin: how many job seekers there are. ASSUMED endpoint, served by the mock only. */
    async countSeekers(): Promise<Counted> {
      const { items, capped } = await readPages<AdminUserPage["items"][number]>("/admin/users", { role: "seeker" });
      return { count: items.length, capped };
    },
    getSeekerProfile: () => request<SeekerProfile>("GET", "/seekers/me"),
    saveSeekerProfile: (profile: SeekerProfileInput) =>
      request<SeekerProfile>("PUT", "/seekers/me", profile),
    /** Step 1 of a CV upload: ask where to send the file. */
    requestCvUpload: (input: CvUploadRequest) =>
      request<CvUploadTicket>("POST", "/seekers/me/cv/upload-url", input),
    /** Step 3: tell the server the file is uploaded. Returns the whole profile. */
    confirmCv: () => request<SeekerProfile>("POST", "/seekers/me/cv/confirm"),
    cvDownloadUrl: () => request<CvDownload>("GET", "/seekers/me/cv/download-url"),
    /** 204 when done, also when there was no CV. */
    deleteCv: () => request<void>("DELETE", "/seekers/me/cv"),
    /** Forget the CSRF token without calling the server, for when the server ended the session. */
    forgetSession() {
      csrfToken = null;
    },
    async logout(): Promise<void> {
      try {
        await request<void>("POST", "/auth/logout");
      } finally {
        csrfToken = null;
      }
    },
  };
}

export type Api = ReturnType<typeof createApi>;
