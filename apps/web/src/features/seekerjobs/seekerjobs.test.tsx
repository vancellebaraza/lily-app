import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/Toast";
import { ApiError, createApi } from "@/lib/api/client";
import type { Api } from "@/lib/api/client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "@/lib/api/mock";
import type { JobInput, MyApplication, PublicJob, PublicJobDetail } from "@/lib/api/types";

const { holder, route } = vi.hoisted(() => ({
  holder: { api: null as unknown as Api },
  route: { search: "", push: null as unknown as (url: string, options?: unknown) => void },
}));
vi.mock("@/lib/api", async (original) => {
  const actual = await original<typeof import("@/lib/api")>();
  return { ...actual, aiDemo: null, api: new Proxy({}, { get: (_target, key) => Reflect.get(holder.api, key) }) as Api };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: (url: string, options?: unknown) => route.push(url, options) }),
  usePathname: () => "/seeker/jobs",
  useSearchParams: () => new URLSearchParams(route.search),
}));

import { ApplicationsPage } from "./ApplicationsPage";
import { ApplicationsCard, JobsForYouCard } from "./HomeCards";
import { JobDetailPage } from "./JobDetailPage";
import { JobsBoardPage } from "./JobsBoardPage";
import { describeApplyError, describeLoadError } from "./messages";

/** A mock world where each call to `as` signs in a different demo person. Time moves a second per call so jobs sort. */
function world() {
  const store = createMemoryStore();
  let t = Date.UTC(2026, 10, 8, 9, 0, 0);
  const send = createMockFetch(store, () => (t += 1000), { aiDelay: 0 });
  const as = async (email: string) => {
    const api = createApi(send);
    await api.login({ email, password: DEMO_PASSWORD });
    return api;
  };
  return { as, send };
}

const JOB: JobInput = { title: "Warehouse clerk", description: "Receive stock.\nCount it twice.", location: "Nairobi", min_experience_years: 1, salary_max: 45000, skills: [{ name: "stock control", min_years: 2 }] };
async function publish(employer: Api, over: Partial<JobInput> = {}) {
  const job = await employer.createJob({ ...JOB, ...over });
  return employer.publishJob(job.id);
}

async function asSeeker() {
  const w = world();
  const seeker = await w.as("seeker@lily.test");
  holder.api = seeker;
  route.push = vi.fn();
  route.search = "";
  return { ...w, seeker };
}

/** A stand-in API for the answers a real mock cannot easily give (a failure, a slow call). */
function stub(parts: Record<string, unknown>) {
  holder.api = parts as unknown as Api;
  route.push = vi.fn();
}
const never = () => new Promise<never>(() => {});
const apiError = (status: number, code: string, message: string, retryAfter: number | null = null) => new ApiError(status, code as never, message, {}, retryAfter);

function wrap(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>{node}</ToastProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  route.search = "";
});

const publicJob = (over: Partial<PublicJobDetail> = {}): PublicJobDetail => ({
  id: "j1",
  title: "Cashier",
  description: "Handle the till.",
  location: "Nairobi",
  salary_max: 30000,
  min_experience_years: 1,
  skills: [{ name: "cash handling", min_years: 1 }],
  created_at: "2026-11-01T08:00:00.000Z",
  company_name: "Kijani Fresh",
  ...over,
});
const application = (over: Partial<MyApplication> = {}): MyApplication => ({
  id: "a1",
  job_id: "j1",
  status: "submitted",
  created_at: "2026-11-02T08:00:00.000Z",
  job_title: "Cashier",
  company_name: "Kijani Fresh",
  job_status: "open",
  ...over,
});

describe("the words for each apply answer", () => {
  it("409 is 'already applied', 404 is closed, 429 says how long, a network failure says nothing was sent, 500 does not claim it failed", () => {
    expect(describeApplyError(apiError(409, "conflict", "x"))).toMatchObject({ kind: "applied", title: "You have already applied" });
    expect(describeApplyError(apiError(404, "not_found", "x"))).toMatchObject({ kind: "closed", title: "This job is closed" });
    expect(describeApplyError(apiError(429, "rate_limited", "x", 30))).toMatchObject({ kind: "wait", text: "Please wait 30 seconds and try again. Nothing was sent." });
    expect(describeApplyError(apiError(429, "rate_limited", "x")).text).toContain("Please wait a moment");
    expect(describeApplyError(apiError(0, "network_error", "x")).text).toContain("was not sent");
    expect(describeApplyError(apiError(403, "forbidden", "Only job seekers can use this.")).text).toBe("Only job seekers can use this. Nothing was sent.");
    expect(describeApplyError(apiError(422, "validation_error", "Fix it.")).text).toBe("Fix it. Nothing was sent.");
    expect(describeApplyError(apiError(500, "network_error", "x")).text).toContain("couldn’t confirm");
    expect(describeApplyError(new Error("boom")).kind).toBe("other");
  });

  it("never blames the seeker or shows a status number", () => {
    for (const status of [0, 403, 404, 409, 422, 429, 500]) {
      const { title, text } = describeApplyError(apiError(status, "x", "Plain."));
      expect(`${title} ${text}`).not.toMatch(/\b(400|403|404|409|422|429|500)\b|your fault|you did wrong/i);
    }
    expect(describeLoadError(apiError(429, "rate_limited", "x", 5), "jobs")).toContain("5 seconds");
  });
});

describe("Jobs: browse", () => {
  it("shows the open jobs newest first with company, place, pay and skills, and a link to each", async () => {
    await asSeeker();
    wrap(<JobsBoardPage />);
    const items = await screen.findAllByRole("article");
    expect(items).toHaveLength(6);
    expect(within(items[0]).getByRole("heading", { level: 2, name: "Shop assistant" })).toBeInTheDocument();
    expect(within(items[0]).getByText("Kijani Fresh Grocers")).toBeInTheDocument();
    expect(within(items[0]).getByText(/Nairobi · Up to KES 28,000 a month · Posted 5 Nov 2026/)).toBeInTheDocument();
    expect(within(items[0]).getByText("customer service")).toBeInTheDocument();
    expect(within(items[0]).getByRole("link", { name: "Shop assistant" })).toHaveAttribute("href", expect.stringMatching(/^\/seeker\/jobs\/00000000-/));
    expect(screen.getByText("6 jobs shown, newest first.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
  });

  it("has one h1, a labelled search form with the three filters the contract allows", async () => {
    await asSeeker();
    wrap(<JobsBoardPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Jobs" })).toBeInTheDocument();
    const form = screen.getByRole("search", { name: "Search jobs" });
    for (const label of ["Job title", "Place", "Skill"]) expect(within(form).getByLabelText(label)).toBeInTheDocument();
    await screen.findAllByRole("article");
  });

  it("sends the filters from the address to the API, and puts a search in the address", async () => {
    await asSeeker();
    route.search = "q=rider&location=mombasa&skill=riding";
    const browse = vi.spyOn(holder.api, "browseJobs");
    wrap(<JobsBoardPage />);
    const items = await screen.findAllByRole("article");
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent("Delivery rider");
    expect(browse).toHaveBeenCalledWith({ q: "rider", location: "mombasa", skill: "riding" }, null);
    // The form starts from the address.
    expect(screen.getByLabelText("Job title")).toHaveValue("rider");

    cleanup();
    route.search = "";
    wrap(<JobsBoardPage />);
    await screen.findAllByRole("article");
    await userEvent.type(screen.getByLabelText("Skill"), "  EXCEL ");
    await userEvent.type(screen.getByLabelText("Place"), "Nairobi");
    await userEvent.click(screen.getByRole("button", { name: "Search jobs" }));
    expect(route.push).toHaveBeenCalledWith("/seeker/jobs?location=Nairobi&skill=excel", { scroll: false });
  });

  it("says a too-long search is too long, and does not send it", async () => {
    await asSeeker();
    wrap(<JobsBoardPage />);
    await screen.findAllByRole("article");
    fireEvent.change(screen.getByLabelText("Job title"), { target: { value: "x".repeat(101) } });
    await userEvent.click(screen.getByRole("button", { name: "Search jobs" }));
    expect(screen.getByText("Use 100 characters or fewer.")).toBeInTheDocument();
    expect(route.push).not.toHaveBeenCalled();
  });

  it("says when nothing is open, and when nothing matches (with a way to clear)", async () => {
    stub({ browseJobs: async () => ({ items: [], next_cursor: null }), listAllMyApplications: async () => ({ items: [], capped: false }) });
    wrap(<JobsBoardPage />);
    expect(await screen.findByText("No jobs are open right now")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to my profile" })).toHaveAttribute("href", "/seeker/profile");
    cleanup();

    route.search = "skill=welding";
    stub({ browseJobs: async () => ({ items: [], next_cursor: null }), listAllMyApplications: async () => ({ items: [], capped: false }) });
    wrap(<JobsBoardPage />);
    expect(await screen.findByText("No jobs match")).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: "Clear filters" })[1]);
    expect(route.push).toHaveBeenCalledWith("/seeker/jobs", { scroll: false });
  });

  it("shows a skeleton while loading", () => {
    stub({ browseJobs: never, listAllMyApplications: never });
    wrap(<JobsBoardPage />);
    expect(screen.getByRole("status", { name: "Loading jobs" })).toBeInTheDocument();
  });

  it("says plainly when it cannot load, and Try again reads it again; a 429 says how long to wait", async () => {
    const browse = vi.fn().mockRejectedValueOnce(apiError(0, "network_error", "x")).mockResolvedValue({ items: [], next_cursor: null });
    stub({ browseJobs: browse, listAllMyApplications: async () => ({ items: [], capped: false }) });
    wrap(<JobsBoardPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Check your connection, then try again.");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No jobs are open right now")).toBeInTheDocument();
    cleanup();

    stub({ browseJobs: async () => Promise.reject(apiError(429, "rate_limited", "x", 20)), listAllMyApplications: async () => ({ items: [], capped: false }) });
    wrap(<JobsBoardPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Please wait 20 seconds and try again.");
  });

  it("Show more loads the next page, and a failure of that page keeps what is already shown", async () => {
    const { as } = await asSeeker();
    const employer = await as("employer@lily.test");
    for (let n = 0; n < 17; n++) await publish(employer, { title: `Cashier ${n}` });
    holder.api = await as("seeker@lily.test");
    wrap(<JobsBoardPage />);
    expect(await screen.findAllByRole("article")).toHaveLength(20);
    expect(screen.getByText(/20 jobs shown, newest first/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    await waitFor(() => expect(screen.getAllByRole("article")).toHaveLength(23));
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
    cleanup();

    const first = { items: [publicJobRow("a"), publicJobRow("b")], next_cursor: "c2" };
    stub({
      browseJobs: vi.fn().mockResolvedValueOnce(first).mockRejectedValue(apiError(0, "network_error", "x")),
      listAllMyApplications: async () => ({ items: [], capped: false }),
    });
    wrap(<JobsBoardPage />);
    await screen.findAllByRole("article");
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByText(/couldn’t load more jobs/)).toBeInTheDocument();
    expect(screen.getAllByRole("article")).toHaveLength(2);
  });

  it("marks the jobs the seeker already applied for, with the word Applied", async () => {
    const { seeker } = await asSeeker();
    const target = (await seeker.browseJobs({})).items[1];
    await seeker.applyToJob(target.id);
    wrap(<JobsBoardPage />);
    const items = await screen.findAllByRole("article");
    await waitFor(() => expect(screen.getAllByText("Applied")).toHaveLength(1));
    const marked = items.find((item) => within(item).queryByText("Applied"));
    expect(marked).toHaveTextContent(target.title);
    expect(within(marked as HTMLElement).getByRole("link", { name: /View application/ })).toBeInTheDocument();
  });
});

const publicJobRow = (id: string): PublicJob => {
  const row: Partial<PublicJobDetail> = publicJob({ id, title: `Job ${id}` });
  delete row.description;
  return row as PublicJob;
};

describe("Job detail", () => {
  it("shows everything the API returns: title, company, place, pay, experience, date, description and every skill with its years", async () => {
    stub({ getPublicJob: async () => publicJob({ skills: [{ name: "cash handling", min_years: 1 }, { name: "excel", min_years: 0 }, { name: "tills", min_years: 2.5 }] }), listAllMyApplications: async () => ({ items: [], capped: false }) });
    wrap(<JobDetailPage id="j1" />);
    expect(await screen.findByRole("heading", { level: 1, name: "Cashier" })).toBeInTheDocument();
    expect(screen.getByText("Kijani Fresh")).toBeInTheDocument();
    expect(screen.getByText("Nairobi")).toBeInTheDocument();
    expect(screen.getByText("Up to KES 30,000 a month")).toBeInTheDocument();
    expect(screen.getByText("1 year experience or more")).toBeInTheDocument();
    expect(screen.getByText("1 Nov 2026")).toBeInTheDocument();
    expect(screen.getByText("Handle the till.")).toBeInTheDocument();
    expect(screen.getByText(/cash handling/)).toHaveTextContent("1+ year");
    expect(screen.getByText(/excel/)).toHaveTextContent("any experience");
    expect(screen.getByText(/tills/)).toHaveTextContent("2.5+ years");
    expect(screen.getByRole("link", { name: "← All jobs" })).toHaveAttribute("href", "/seeker/jobs");
  });

  it("says so for what the employer left out, instead of a blank", async () => {
    stub({ getPublicJob: async () => publicJob({ company_name: "", location: "", salary_max: null, min_experience_years: 0, description: "", skills: [] }), listAllMyApplications: async () => ({ items: [], capped: false }) });
    wrap(<JobDetailPage id="j1" />);
    await screen.findByRole("heading", { level: 1 });
    for (const text of ["Company name not given", "Place not given", "Pay not stated", "No experience needed", "The employer has not added a description.", "No particular skills are listed."]) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
  });

  it("goes back to the list with the same filters", async () => {
    route.search = "from=q%3Drider";
    stub({ getPublicJob: async () => publicJob(), listAllMyApplications: async () => ({ items: [], capped: false }) });
    wrap(<JobDetailPage id="j1" />);
    expect(await screen.findByRole("link", { name: "← All jobs" })).toHaveAttribute("href", "/seeker/jobs?q=rider");
  });

  it("shows a skeleton, a plain error with Try again, and 'isn’t open any more' for a 404", async () => {
    stub({ getPublicJob: never, listAllMyApplications: never });
    wrap(<JobDetailPage id="j1" />);
    expect(screen.getByRole("status", { name: "Loading the job" })).toBeInTheDocument();
    cleanup();

    const get = vi.fn().mockRejectedValueOnce(apiError(0, "network_error", "x")).mockResolvedValue(publicJob());
    stub({ getPublicJob: get, listAllMyApplications: async () => ({ items: [], capped: false }) });
    wrap(<JobDetailPage id="j1" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t load this job");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Cashier" })).toBeInTheDocument();
    cleanup();

    stub({ getPublicJob: async () => Promise.reject(apiError(404, "not_found", "x")), listAllMyApplications: async () => ({ items: [], capped: false }) });
    wrap(<JobDetailPage id="j1" />);
    expect(await screen.findByRole("heading", { level: 1, name: "This job isn’t open any more" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Browse other jobs" })).toHaveAttribute("href", "/seeker/jobs");
    expect(screen.getByRole("link", { name: "My applications" })).toHaveAttribute("href", "/seeker/applications");
  });

  it("shows the Applied state, with the date, when the seeker already applied, and no Apply button", async () => {
    stub({ getPublicJob: async () => publicJob(), listAllMyApplications: async () => ({ items: [application()], capped: false }) });
    wrap(<JobDetailPage id="j1" />);
    expect(await screen.findByRole("heading", { level: 2, name: "Applied" })).toBeInTheDocument();
    expect(screen.getByText(/You applied on 2 Nov 2026/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Apply/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See my applications" })).toHaveAttribute("href", "/seeker/applications");
  });
});

describe("Apply", () => {
  const open = async () => {
    const { as, seeker } = await asSeeker();
    const employer = await as("employer@lily.test");
    const job = await publish(employer);
    holder.api = await as("seeker@lily.test");
    void seeker;
    wrap(<JobDetailPage id={job.id} />);
    await screen.findByRole("heading", { level: 1, name: "Warehouse clerk" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Apply for this job" })).toBeEnabled());
    return { job, as };
  };

  it("asks first: Apply opens a confirm step that says what the employer sees, and nothing is sent until 'Yes, apply'", async () => {
    await open();
    const send = vi.spyOn(holder.api, "applyToJob");
    await userEvent.click(screen.getByRole("button", { name: "Apply for this job" }));
    const group = screen.getByRole("group", { name: "Apply for Warehouse clerk?" });
    expect(group).toHaveTextContent("The employer will see your headline, place, skills and years of experience");
    expect(group).toHaveTextContent("Your name, email and phone stay hidden");
    expect(screen.getByRole("button", { name: "Yes, apply" })).toHaveFocus();
    expect(send).not.toHaveBeenCalled();
  });

  it("Cancel and Escape close the confirm step and give the focus back, without sending", async () => {
    await open();
    const send = vi.spyOn(holder.api, "applyToJob");
    await userEvent.click(screen.getByRole("button", { name: "Apply for this job" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Apply for this job" })).toHaveFocus());
    await userEvent.click(screen.getByRole("button", { name: "Apply for this job" }));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
  });

  it("201: the button is replaced at once by Applied, one request is sent, and it shows in the list and for the employer", async () => {
    const { job, as } = await open();
    const send = vi.spyOn(holder.api, "applyToJob");
    await userEvent.click(screen.getByRole("button", { name: "Apply for this job" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, apply" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Applied" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Apply|Yes/ })).not.toBeInTheDocument();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(job.id);
    expect(await screen.findByText("Application sent.")).toBeInTheDocument();
    expect((await holder.api.listMyApplications()).items[0]).toMatchObject({ job_id: job.id, status: "submitted" });
    expect((await (await as("employer@lily.test")).getJob(job.id)).applicant_count).toBe(1);
  });

  it("a double press on 'Yes, apply' sends one application", async () => {
    await open();
    const send = vi.spyOn(holder.api, "applyToJob");
    await userEvent.click(screen.getByRole("button", { name: "Apply for this job" }));
    const yes = screen.getByRole("button", { name: "Yes, apply" });
    await userEvent.dblClick(yes);
    await screen.findByRole("heading", { level: 2, name: "Applied" });
    expect(send).toHaveBeenCalledTimes(1);
  });

  /** One job page where applying gets a chosen answer. */
  const applying = async (answer: () => Promise<unknown>) => {
    stub({ getPublicJob: async () => publicJob(), listAllMyApplications: async () => ({ items: [], capped: false }), applyToJob: vi.fn(answer) });
    wrap(<JobDetailPage id="j1" />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Apply for this job" })).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: "Apply for this job" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, apply" }));
  };

  it("409: switches to Applied, with no error", async () => {
    let applied = false;
    stub({
      getPublicJob: async () => publicJob(),
      listAllMyApplications: async () => ({ items: applied ? [application()] : [], capped: false }),
      applyToJob: async () => {
        applied = true;
        throw apiError(409, "conflict", "You have already applied for this job.");
      },
    });
    wrap(<JobDetailPage id="j1" />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Apply for this job" })).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: "Apply for this job" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, apply" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Applied" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("404: says the job is closed, nothing was sent, and removes the Apply button", async () => {
    await applying(() => Promise.reject(apiError(404, "not_found", "x")));
    expect(await screen.findByRole("heading", { level: 2, name: "This job has just closed" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Apply for this job/ })).not.toBeInTheDocument();
  });

  it("429: says how long to wait and keeps the Apply button so it can be tried again", async () => {
    await applying(() => Promise.reject(apiError(429, "rate_limited", "x", 45)));
    expect(await screen.findByRole("alert")).toHaveTextContent("Please wait 45 seconds and try again. Nothing was sent.");
    expect(screen.getByRole("button", { name: "Apply for this job" })).toBeEnabled();
  });

  it("no connection, a server error and a refusal each say what happened and keep the button", async () => {
    await applying(() => Promise.reject(apiError(0, "network_error", "x")));
    expect(await screen.findByRole("alert")).toHaveTextContent("your application was not sent");
    cleanup();
    await applying(() => Promise.reject(apiError(500, "network_error", "x")));
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t confirm that your application was sent");
    cleanup();
    await applying(() => Promise.reject(apiError(403, "forbidden", "Only job seekers can use this.")));
    expect(await screen.findByRole("alert")).toHaveTextContent("Only job seekers can use this. Nothing was sent.");
    expect(screen.getByRole("button", { name: "Apply for this job" })).toBeEnabled();
  });

  it("an error from a first try is cleared when the seeker tries again and it works", async () => {
    const send = vi.fn().mockRejectedValueOnce(apiError(0, "network_error", "x")).mockResolvedValue({ id: "a9", job_id: "j1", status: "submitted", created_at: "2026-11-08T09:00:00.000Z" });
    stub({ getPublicJob: async () => publicJob(), listAllMyApplications: async () => ({ items: [], capped: false }), applyToJob: send });
    wrap(<JobDetailPage id="j1" />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Apply for this job" })).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: "Apply for this job" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, apply" }));
    await screen.findByRole("alert");
    await userEvent.click(screen.getByRole("button", { name: "Apply for this job" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, apply" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Applied" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("the button stays off until we know whether the seeker already applied, and works if that cannot be read (a 409 settles it)", async () => {
    stub({ getPublicJob: async () => publicJob(), listAllMyApplications: never });
    wrap(<JobDetailPage id="j1" />);
    await screen.findByRole("heading", { level: 1, name: "Cashier" });
    expect(screen.getByRole("button", { name: "Apply for this job" })).toBeDisabled();
    cleanup();
    stub({ getPublicJob: async () => publicJob(), listAllMyApplications: async () => Promise.reject(apiError(0, "network_error", "x")) });
    wrap(<JobDetailPage id="j1" />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Apply for this job" })).toBeEnabled());
  });
});

describe("Applications", () => {
  it("lists them newest first with job, company, date and the status in plain words; a closed job is marked and not a link", async () => {
    const { as, seeker } = await asSeeker();
    const employer = await as("employer@lily.test");
    const first = await publish(employer, { title: "Night guard" });
    const second = await publish(employer, { title: "Day guard" });
    const mine = await as("seeker@lily.test");
    holder.api = mine;
    await mine.applyToJob(first.id);
    await mine.applyToJob(second.id);
    await (await as("employer@lily.test")).closeJob(first.id);
    holder.api = await as("seeker@lily.test");
    void seeker;
    wrap(<ApplicationsPage />);
    const rows = await screen.findAllByRole("article");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByRole("heading", { level: 2 })).toHaveTextContent("Day guard");
    expect(within(rows[0]).getByRole("link", { name: "Day guard" })).toHaveAttribute("href", `/seeker/jobs/${second.id}`);
    expect(within(rows[0]).getByText("Sent")).toBeInTheDocument();
    expect(within(rows[0]).getByText("Sent. The employer has not looked at it yet.")).toBeInTheDocument();
    expect(within(rows[0]).getByText(/Applied \d+ \w+ 2026/)).toBeInTheDocument();
    expect(within(rows[1]).getByRole("heading", { level: 2 })).toHaveTextContent("Night guard");
    expect(within(rows[1]).queryByRole("link")).not.toBeInTheDocument();
    expect(within(rows[1]).getByText("This job is closed. It is no longer taking applications.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Applications" })).toBeInTheDocument();
  });

  it("says the status in words for each of the three", async () => {
    stub({
      listMyApplications: async () => ({
        items: [application({ id: "1", status: "submitted" }), application({ id: "2", status: "reviewed" }), application({ id: "3", status: "rejected", company_name: "" })],
        next_cursor: null,
      }),
    });
    wrap(<ApplicationsPage />);
    const rows = await screen.findAllByRole("article");
    expect(within(rows[1]).getByText("Reviewed")).toBeInTheDocument();
    expect(within(rows[1]).getByText("The employer has looked at your application.")).toBeInTheDocument();
    expect(within(rows[2]).getByText("Not selected")).toBeInTheDocument();
    expect(within(rows[2]).getByText("The employer chose someone else for this job.")).toBeInTheDocument();
    expect(within(rows[2]).getByText("Company name not given")).toBeInTheDocument();
  });

  it("empty state points to Jobs", async () => {
    await asSeeker();
    wrap(<ApplicationsPage />);
    expect(await screen.findByText("You haven’t applied for any jobs yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Find a job" })).toHaveAttribute("href", "/seeker/jobs");
  });

  it("shows a skeleton, an error with Try again, and Show more with a failure that keeps what is shown", async () => {
    stub({ listMyApplications: never });
    wrap(<ApplicationsPage />);
    expect(screen.getByRole("status", { name: "Loading your applications" })).toBeInTheDocument();
    cleanup();

    const list = vi.fn().mockRejectedValueOnce(apiError(0, "network_error", "x")).mockResolvedValue({ items: [], next_cursor: null });
    stub({ listMyApplications: list });
    wrap(<ApplicationsPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t load your applications");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("You haven’t applied for any jobs yet")).toBeInTheDocument();
    cleanup();

    const more = vi
      .fn()
      .mockResolvedValueOnce({ items: [application({ id: "1" }), application({ id: "2" })], next_cursor: "n" })
      .mockResolvedValueOnce({ items: [application({ id: "3" })], next_cursor: null });
    stub({ listMyApplications: more });
    wrap(<ApplicationsPage />);
    await screen.findAllByRole("article");
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    await waitFor(() => expect(screen.getAllByRole("article")).toHaveLength(3));
    expect(more).toHaveBeenLastCalledWith("n");
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
    cleanup();

    stub({ listMyApplications: vi.fn().mockResolvedValueOnce({ items: [application()], next_cursor: "n" }).mockRejectedValue(apiError(0, "network_error", "x")) });
    wrap(<ApplicationsPage />);
    await screen.findAllByRole("article");
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByText(/couldn’t load more applications/)).toBeInTheDocument();
    expect(screen.getAllByRole("article")).toHaveLength(1);
  });
});

describe("Home cards", () => {
  it("Jobs for you shows the real count of open jobs, with no Soon chip, and links to Jobs", async () => {
    await asSeeker();
    wrap(<JobsForYouCard />);
    const card = screen.getByRole("region", { name: "Jobs for you" });
    expect(await within(card).findByText("6")).toBeInTheDocument();
    expect(within(card).getByText(/open jobs you can apply for/)).toBeInTheDocument();
    expect(within(card).queryByText("Soon")).not.toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Browse jobs" })).toHaveAttribute("href", "/seeker/jobs");
  });

  it("Jobs for you says '100+' when there are more than a page, and handles none and a failure", async () => {
    stub({ countOpenJobs: async () => ({ count: 100, capped: true }) });
    wrap(<JobsForYouCard />);
    expect(await screen.findByText("100+")).toBeInTheDocument();
    cleanup();
    stub({ countOpenJobs: async () => ({ count: 0, capped: false }) });
    wrap(<JobsForYouCard />);
    expect(await screen.findByText(/No jobs are open right now/)).toBeInTheDocument();
    cleanup();
    stub({ countOpenJobs: never });
    wrap(<JobsForYouCard />);
    expect(screen.getByRole("status", { name: "Loading open jobs" })).toBeInTheDocument();
    cleanup();
    const count = vi.fn().mockRejectedValueOnce(apiError(0, "network_error", "x")).mockResolvedValue({ count: 3, capped: false });
    stub({ countOpenJobs: count });
    wrap(<JobsForYouCard />);
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t load the jobs.");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("3")).toBeInTheDocument();
  });

  it("Applications shows how many were sent and how many are waiting, and points to Jobs when there are none", async () => {
    stub({
      listAllMyApplications: async () => ({
        items: [application({ id: "1" }), application({ id: "2", status: "reviewed" }), application({ id: "3", status: "rejected" }), application({ id: "4" })],
        capped: false,
      }),
    });
    wrap(<ApplicationsCard />);
    const card = screen.getByRole("region", { name: "Applications" });
    expect(await within(card).findByText("4")).toBeInTheDocument();
    expect(within(card).getByText("applications sent, 2 waiting for a reply")).toBeInTheDocument();
    expect(within(card).queryByText("Soon")).not.toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "See applications" })).toHaveAttribute("href", "/seeker/applications");
    cleanup();

    stub({ listAllMyApplications: async () => ({ items: [], capped: false }) });
    wrap(<ApplicationsCard />);
    expect(await screen.findByText(/You haven’t applied for a job yet/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Find a job" })).toHaveAttribute("href", "/seeker/jobs");
    cleanup();

    stub({ listAllMyApplications: async () => ({ items: [application()], capped: false }) });
    wrap(<ApplicationsCard />);
    expect(await screen.findByText("application sent, 1 waiting for a reply")).toBeInTheDocument();
    cleanup();

    stub({ listAllMyApplications: async () => Promise.reject(apiError(0, "network_error", "x")) });
    wrap(<ApplicationsCard />);
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t load your applications.");
  });

  it("the Applications card updates after the seeker applies (same data as the job page)", async () => {
    const { as } = await asSeeker();
    const job = await publish(await as("employer@lily.test"));
    holder.api = await as("seeker@lily.test");
    wrap(
      <>
        <ApplicationsCard />
        <JobDetailPage id={job.id} />
      </>,
    );
    const card = screen.getByRole("region", { name: "Applications" });
    expect(await within(card).findByText(/You haven’t applied/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Apply for this job" })).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: "Apply for this job" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, apply" }));
    expect(await within(card).findByText("application sent, 1 waiting for a reply")).toBeInTheDocument();
  });
});
