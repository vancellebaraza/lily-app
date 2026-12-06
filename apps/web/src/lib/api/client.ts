import type {
  AdminStats,
  ChatMessage,
  ChatMessagePage,
  ChatThreadList,
  Announcement,
  AnnouncementInput,
  AnnouncementPage,
  SeekerAnnouncementPage,
  AuditPage,
  SignupDay,
  AdminAccount,
  AdminAccountInput,
  AdminPaymentPage,
  AdminUserPage,
  Approval,
  AiConsent,
  AiCv,
  AuthResponse,
  CreateCvInput,
  CvReview,
  Candidate,
  CandidateContact,
  Counted,
  AiJobDraft,
  Job,
  JobDraftInput,
  JobInput,
  JobPage,
  Application,
  AdminPaymentFilter,
  ApplicantPage,
  EmployerSummary,
  MatchExplanation,
  JobBrowseParams,
  MyApplicationPage,
  PublicJobDetail,
  PublicJobPage,
  Decision,
  CvDownload,
  CvUploadRequest,
  PhotoUploadRequest,
  CvUploadTicket,
  ErrorBody,
  ErrorCode,
  LoginInput,
  PaymentStatus,
  SearchPage,
  SearchParams,
  StkStarted,
  UnlockPrice,
  SeekerProfile,
  CompanyProfile,
  SeekerProfileInput,
  SignupInput,
  StatusResponse,
} from "./types";
import { JOB_BROWSE_LIMITS, SEARCH_LIMITS } from "./types";

/** Anything shaped like the browser's fetch. Mock mode swaps in its own. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly fields: Record<string, string>;
  /** Seconds from the Retry-After header on a 429, when there was one. */
  readonly retryAfter: number | null;

  constructor(
    status: number,
    code: ErrorCode,
    message: string,
    fields: Record<string, string> = {},
    retryAfter: number | null = null,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.retryAfter = retryAfter;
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

const NETWORK_MESSAGE = "We can't reach Apptitude right now. Check your connection and try again.";

function readError(status: number, body: unknown, retryAfter: number | null = null): ApiError {
  const error = (body as Partial<ErrorBody> | null)?.error;
  if (error && typeof error.code === "string" && typeof error.message === "string") {
    return new ApiError(status, error.code as ErrorCode, error.message, error.fields ?? {}, retryAfter);
  }
  return new ApiError(status, "network_error", "Something went wrong. Please try again.");
}

export function createApi(fetchImpl: FetchLike, baseUrl = "/api") {
  let csrfToken: string | null = null;
  let handlers: ErrorHandlers = {};

  /** Like `request`, but also says which success status came back (the unlock start answers 201 or 200). */
  async function requestWithStatus<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; data: T }> {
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

    if (response.status === 204) return { status: 204, data: undefined as T };

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const wait = Number(response.headers.get("Retry-After"));
      const error = readError(response.status, payload, Number.isFinite(wait) && wait > 0 ? wait : null);
      if (!OWN_ERROR_PATHS.has(path)) {
        if (error.code === "unauthenticated") handlers.onUnauthenticated?.();
        if (error.code === "not_approved") handlers.onNotApproved?.();
      }
      throw error;
    }
    return { status: response.status, data: payload as T };
  }

  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    return (await requestWithStatus<T>(method, path, body)).data;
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
    /** Admin or superadmin: the totals the backend counts (employers by status, seekers, held payments). */
    getAdminStats: () => request<AdminStats>("GET", "/admin/stats"),
    /**
     * Admin or superadmin: every payment started at or after `since` (all of them when null), newest first.
     * Reads page after page with no upper limit; because the list is newest first it stops at the first
     * payment older than `since`. A cursor seen twice ends the loop, so a server fault can't spin forever.
     */
    async listAdminPaymentsSince(since: string | null): Promise<{ items: AdminPaymentPage["items"]; pages: number }> {
      const items: AdminPaymentPage["items"] = [];
      const seen = new Set<string>();
      let cursor: string | null = null;
      let pages = 0;
      const from = since ? Date.parse(since) : Number.NEGATIVE_INFINITY;
      for (;;) {
        const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
        if (cursor) query.set("cursor", cursor);
        const page: AdminPaymentPage = await request("GET", `/admin/payments?${query}`);
        pages++;
        for (const item of page.items) {
          if (Date.parse(item.created_at) < from) return { items, pages };
          items.push(item);
        }
        cursor = page.next_cursor;
        if (!cursor || seen.has(cursor)) return { items, pages };
        seen.add(cursor);
      }
    },
    /** Admin or superadmin: every payment, newest first, read in pages. `capped` when there were more. */
    listAllAdminPayments: () => readPages<AdminPaymentPage["items"][number]>("/admin/payments", {}),
    /** Superadmin: one page of the audit log, newest first. Filters are the backend's: action, actor_id, target_id. */
    listAudit: (params: { cursor?: string | null; limit?: number; action?: string; actor_id?: string; target_id?: string }) => {
      const query = new URLSearchParams({ limit: String(params.limit ?? 50) });
      if (params.cursor) query.set("cursor", params.cursor);
      if (params.action) query.set("action", params.action);
      if (params.actor_id) query.set("actor_id", params.actor_id);
      if (params.target_id) query.set("target_id", params.target_id);
      return request<AuditPage>("GET", `/superadmin/audit-log?${query}`);
    },
    /** Superadmin: the newest audit log entries. */
    recentAudit: (limit = 8) => request<AuditPage>("GET", `/superadmin/audit-log?limit=${limit}`),
    /** ASSUMED endpoint (see SignupDay): mock mode only. */
    signupsByDay: async (days: 30 | 90 | 365) => (await request<{ days: SignupDay[] }>("GET", `/superadmin/stats/signups?days=${days}`)).days,
    /** Superadmin: every admin that is not removed, oldest first. */
    listAdmins: async () => (await request<{ items: AdminAccount[] }>("GET", "/superadmin/admins")).items,
    /** Superadmin: add an admin. 409 when the email already has an account. */
    createAdmin: (input: AdminAccountInput) => request<AdminAccount>("POST", "/superadmin/admins", input),
    /** Superadmin: the admin can no longer log in, and their open sessions end. */
    disableAdmin: (id: string) => request<AdminAccount>("POST", `/superadmin/admins/${encodeURIComponent(id)}/disable`),
    enableAdmin: (id: string) => request<AdminAccount>("POST", `/superadmin/admins/${encodeURIComponent(id)}/enable`),
    /** Superadmin: remove for good. Cannot be undone; the email stays taken. Answers 204. */
    removeAdmin: (id: string) => request<void>("DELETE", `/superadmin/admins/${encodeURIComponent(id)}`),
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
    /**
     * Admin: payments, newest first, one page at a time. `needs_review_count` is the total held for a
     * person, whatever the filter. Read only: there is no route to resolve a held payment.
     */
    listAdminPayments: (status: AdminPaymentFilter | null, cursor?: string | null, limit = 20) => {
      const query = new URLSearchParams({ limit: String(limit) });
      if (status) query.set("status", status);
      if (cursor) query.set("cursor", cursor);
      return request<AdminPaymentPage>("GET", `/admin/payments?${query}`);
    },
    /** Admin: a short advisory summary of an employer and its flags. Changes nothing; counts against the admin allowance. */
    summariseEmployer: (employerId: string) => request<EmployerSummary>("POST", `/admin/ai/employers/${encodeURIComponent(employerId)}/summary`),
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
    /**
     * Approved employers only. Every filter is optional. Skills go as repeated `skills=` values; the
     * cursor is the opaque `next_cursor` of the page before.
     */
    searchCandidates: (params: SearchParams, cursor?: string | null) => {
      const query = new URLSearchParams();
      if (params.job_id) query.set("job_id", params.job_id);
      for (const skill of params.skills ?? []) query.append("skills", skill);
      if (params.location) query.set("location", params.location);
      if (params.availability) query.set("availability", params.availability);
      if (params.min_experience_years !== undefined) query.set("min_experience_years", String(params.min_experience_years));
      if (params.max_salary !== undefined) query.set("max_salary", String(params.max_salary));
      query.set("limit", String(SEARCH_LIMITS.pageSize));
      if (cursor) query.set("cursor", cursor);
      return request<SearchPage>("GET", `/search/candidates?${query}`);
    },
    /** A candidate without contact details. `unlocked` says whether this employer may read them. */
    getCandidate: (id: string) => request<Candidate>("GET", `/candidates/${encodeURIComponent(id)}`),
    /** 403 not_unlocked unless this employer has unlocked the candidate. */
    getCandidateContact: (id: string) =>
      request<CandidateContact>("GET", `/candidates/${encodeURIComponent(id)}/contact`),
    /** The fee for one unlock. The app never sends an amount. */
    getUnlockPrice: () => request<UnlockPrice>("GET", "/payments/unlock-price"),
    /**
     * Ask M-Pesa to prompt the phone. 201 is a new payment; 200 is one already running for this
     * candidate (the phone sent is then ignored). `resumed` tells them apart.
     */
    async startUnlock(candidateId: string, phone: string): Promise<StkStarted & { resumed: boolean }> {
      const { status, data } = await requestWithStatus<StkStarted>("POST", "/payments/stk", {
        candidate_id: candidateId,
        phone,
      });
      return { ...data, resumed: status === 200 };
    },
    paymentStatus: (paymentId: string) =>
      request<PaymentStatus>("GET", `/payments/${encodeURIComponent(paymentId)}/status`),
    getAiConsent: () => request<AiConsent>("GET", "/ai/consent"),
    /** Agrees to the current wording. Works even while the helper is switched off. */
    giveAiConsent: () => request<AiConsent>("POST", "/ai/consent", { agree: true }),
    /** These three take several seconds. Nothing is saved by them. */
    reviewCv: () => request<CvReview>("POST", "/ai/cv/review"),
    rewriteCv: () => request<AiCv>("POST", "/ai/cv/rewrite"),
    createCv: (input: CreateCvInput) => request<AiCv>("POST", "/ai/cv/create", input),
    /** Employer jobs: approved employers only. Newest first. `capped` is true when there were more than we read. */
    listJobs: (cursor?: string | null) => {
      const query = new URLSearchParams({ limit: "20" });
      if (cursor) query.set("cursor", cursor);
      return request<JobPage>("GET", `/employers/me/jobs?${query}`);
    },
    getJob: (id: string) => request<Job>("GET", `/employers/me/jobs/${encodeURIComponent(id)}`),
    /** 201: a new job, always a draft. */
    createJob: (input: JobInput) => request<Job>("POST", "/employers/me/jobs", input),
    /** Replaces the whole job, skills included. A closed job is 409. */
    updateJob: (id: string, input: JobInput) => request<Job>("PUT", `/employers/me/jobs/${encodeURIComponent(id)}`, input),
    /** Draft to open. 422 with `fields` when title or description is missing; 409 from any other state. */
    publishJob: (id: string) => request<Job>("POST", `/employers/me/jobs/${encodeURIComponent(id)}/publish`),
    /** Open to closed. 409 from any other state. */
    closeJob: (id: string) => request<Job>("POST", `/employers/me/jobs/${encodeURIComponent(id)}/close`),
    /** Takes seconds. Nothing is saved: the employer reviews the draft and saves it as a job. */
    draftJob: (input: JobDraftInput) => request<AiJobDraft>("POST", "/ai/jobs/draft", input),
    /** Every one of the employer's jobs (for the job picker), read in pages of 100. */
    async listAllJobs(): Promise<{ items: JobPage["items"]; capped: boolean }> {
      return readPages<JobPage["items"][number]>("/employers/me/jobs", {});
    },
    /**
     * Seeker: the public board, newest first. Filters are optional and combined. The cursor is the API's
     * own. `limit` is only for counting (the home card asks for 100).
     */
    browseJobs: (params: JobBrowseParams, cursor?: string | null, limit: number = JOB_BROWSE_LIMITS.pageSize) => {
      const query = new URLSearchParams();
      if (params.q) query.set("q", params.q);
      if (params.location) query.set("location", params.location);
      if (params.skill) query.set("skill", params.skill);
      query.set("limit", String(limit));
      if (cursor) query.set("cursor", cursor);
      return request<PublicJobPage>("GET", `/jobs?${query}`);
    },
    /** A draft, closed or unknown job is 404. */
    getPublicJob: (id: string) => request<PublicJobDetail>("GET", `/jobs/${encodeURIComponent(id)}`),
    /** Employer: who applied for one of their jobs, newest first. Read only: the API has no way to change a status. */
    listApplicants: (jobId: string, cursor?: string | null, limit = 20) => {
      const query = new URLSearchParams({ limit: String(limit) });
      if (cursor) query.set("cursor", cursor);
      return request<ApplicantPage>("GET", `/employers/me/jobs/${encodeURIComponent(jobId)}/applications?${query}`);
    },
    /**
     * Employer: why this candidate fits this job. Always has the rule-based reasons; the AI summary only
     * when `ai_summary_available`. Takes seconds when the AI is asked, no wait when it is cached.
     */
    explainMatch: (candidateId: string, jobId: string) =>
      request<MatchExplanation>("POST", `/ai/candidates/${encodeURIComponent(candidateId)}/summary`, { job_id: jobId }),
    /** 201 a new application. 409 already applied. 404 the job is not open. */
    applyToJob: (id: string) => request<Application>("POST", `/jobs/${encodeURIComponent(id)}/apply`),
    listMyApplications: (cursor?: string | null) => {
      const query = new URLSearchParams({ limit: "20" });
      if (cursor) query.set("cursor", cursor);
      return request<MyApplicationPage>("GET", `/seekers/me/applications?${query}`);
    },
    /** Every application (pages of 100), to know which jobs were applied for and to count them. */
    listAllMyApplications: () => readPages<MyApplicationPage["items"][number]>("/seekers/me/applications", {}),
    /** How many open jobs there are, from one page of 100. `capped` means there are more. */
    async countOpenJobs(): Promise<Counted> {
      const page = await request<PublicJobPage>("GET", "/jobs?limit=100");
      return { count: page.items.length, capped: page.next_cursor !== null };
    },
    /** Staff chat (admin and superadmin). Every thread the caller sees. */
    listChatThreads: () => request<ChatThreadList>("GET", "/staff-chat/threads"),
    /** Newest first, 50 a page; pass `next_cursor` for earlier ones. */
    listChatMessages: (threadId: string, cursor?: string | null) => {
      const query = new URLSearchParams({ limit: "50" });
      if (cursor) query.set("cursor", cursor);
      return request<ChatMessagePage>("GET", `/staff-chat/threads/${encodeURIComponent(threadId)}/messages?${query}`);
    },
    /** 429 after 30 in 10 minutes (retryAfter is set). */
    sendChatMessage: (threadId: string, body: string) =>
      request<ChatMessage>("POST", `/staff-chat/threads/${encodeURIComponent(threadId)}/messages`, { body }),
    /** Superadmin only: writes to that admin, starting the thread if needed. */
    sendDirectChatMessage: (adminId: string, body: string) =>
      request<ChatMessage>("POST", `/staff-chat/direct/${encodeURIComponent(adminId)}/messages`, { body }),
    readChatThread: (threadId: string) => request<void>("POST", `/staff-chat/threads/${encodeURIComponent(threadId)}/read`),
    getChatUnreadCount: () => request<{ unread_count: number }>("GET", "/staff-chat/unread-count"),
    /** Admin or superadmin: live announcements, newest first, 20 a page. */
    listAnnouncements: (cursor?: string | null) => {
      const query = new URLSearchParams({ limit: "20" });
      if (cursor) query.set("cursor", cursor);
      return request<AnnouncementPage>("GET", `/admin/announcements?${query}`);
    },
    /** Admin or superadmin: send one to every job seeker. 429 after 10 in a day (retryAfter is set). */
    createAnnouncement: (input: AnnouncementInput) => request<Announcement>("POST", "/admin/announcements", input),
    removeAnnouncement: (id: string) => request<void>("DELETE", `/admin/announcements/${encodeURIComponent(id)}`),
    /** Job seeker: announcements newest first, each with read true or false, plus the unread total. */
    listMyAnnouncements: (cursor?: string | null, limit = 20) => {
      const query = new URLSearchParams({ limit: String(limit) });
      if (cursor) query.set("cursor", cursor);
      return request<SeekerAnnouncementPage>("GET", `/seekers/me/announcements?${query}`);
    },
    readAnnouncement: (id: string) => request<void>("POST", `/seekers/me/announcements/${encodeURIComponent(id)}/read`),
    readAllAnnouncements: () => request<void>("POST", "/seekers/me/announcements/read-all"),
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
    /**
     * Profile photo, same three steps as the CV. The backend does not have these yet: mock mode has
     * them, and live they answer 404 until they are built (the photo card then says so).
     */
    requestPhotoUpload: (input: PhotoUploadRequest) =>
      request<CvUploadTicket>("POST", "/seekers/me/photo/upload-url", input),
    confirmPhoto: () => request<SeekerProfile>("POST", "/seekers/me/photo/confirm"),
    /** 204 when done, also when there was no photo. */
    deletePhoto: () => request<void>("DELETE", "/seekers/me/photo"),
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
