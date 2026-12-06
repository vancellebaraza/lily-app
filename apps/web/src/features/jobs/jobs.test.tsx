import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/Toast";
import { ApiError, createApi } from "@/lib/api/client";
import type { Api } from "@/lib/api/client";
import { aiDemoControl, createMemoryStore, createMockFetch, DEMO_PASSWORD } from "@/lib/api/mock";
import type { AiDemo } from "@/lib/api/mock";
import type { AiJobDraft, Job } from "@/lib/api/types";

const { holder, nav } = vi.hoisted(() => ({ holder: { api: null as unknown as Api }, nav: { push: null as unknown as (url: string) => void } }));
vi.mock("@/lib/api", async (original) => {
  const actual = await original<typeof import("@/lib/api")>();
  return { ...actual, aiDemo: null, api: new Proxy({}, { get: (_target, key) => Reflect.get(holder.api, key) }) as Api };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: (url: string) => nav.push(url) }),
  usePathname: () => "/employer/jobs",
  useSearchParams: () => new URLSearchParams(""),
}));

import { JobFormPage } from "./JobFormPage";
import { JobsPage } from "./JobsPage";

let demo: AiDemo;
async function setup() {
  const store = createMemoryStore();
  demo = aiDemoControl(store);
  const api = createApi(createMockFetch(store, Date.now, { aiDelay: 0 }));
  await api.login({ email: "employer@lily.test", password: DEMO_PASSWORD });
  holder.api = api;
  nav.push = vi.fn();
  return api;
}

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
  window.history.replaceState(null, "", "/");
});

const FULL = { title: "Shop supervisor", description: "Run the shop.", location: "Nairobi", salary_max: 60000, min_experience_years: 2, skills: [{ name: "excel", min_years: 1 }] };

/** A stand-in API for the states a real mock cannot easily produce. */
const stub = (parts: Record<string, unknown>) => {
  holder.api = parts as unknown as Api;
  nav.push = vi.fn();
};
const job = (over: Partial<Job> = {}): Job => ({
  id: "j1",
  title: "Cashier",
  description: "Handle the till.",
  location: "Nairobi",
  min_experience_years: 0,
  salary_max: null,
  status: "draft",
  skills: [],
  applicant_count: 0,
  created_at: "2026-11-01T08:00:00.000Z",
  updated_at: "2026-11-01T08:00:00.000Z",
  ...over,
});

describe("jobs list", () => {
  it("loading: a skeleton with a name for screen readers", async () => {
    stub({ listJobs: () => new Promise(() => {}) });
    wrap(<JobsPage />);
    expect(screen.getByRole("status", { name: "Loading your jobs" })).toBeInTheDocument();
  });

  it("empty: invites the first job and offers the AI route", async () => {
    await setup();
    wrap(<JobsPage />);
    expect(await screen.findByText("Post your first job")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Write your first job" })).toHaveAttribute("href", "/employer/jobs/new");
    expect(screen.queryByRole("link", { name: "New job" })).not.toBeInTheDocument();
  });

  it("error: says so plainly and Try again reads the list again", async () => {
    const listJobs = vi.fn().mockRejectedValueOnce(new ApiError(0, "network_error", "x")).mockResolvedValue({ items: [], next_cursor: null });
    stub({ listJobs });
    wrap(<JobsPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t load your jobs");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Post your first job")).toBeInTheDocument();
  });

  it("lists each job with status in words, date, place, applicants and the right quick action", async () => {
    const api = await setup();
    const draft = await api.createJob({ title: "Draft job", description: "x" });
    const open = await api.createJob({ ...FULL, title: "Open job" });
    await api.publishJob(open.id);
    const shut = await api.createJob({ ...FULL, title: "Shut job" });
    await api.publishJob(shut.id);
    await api.closeJob(shut.id);
    wrap(<JobsPage />);
    const cards = await screen.findAllByRole("article");
    expect(cards).toHaveLength(3);
    const byTitle = (title: string) => cards.find((c) => within(c).queryByRole("heading", { name: title }))!;
    expect(within(byTitle("Draft job")).getByText("Draft")).toBeInTheDocument();
    expect(within(byTitle("Draft job")).getByRole("button", { name: "Publish Draft job" })).toBeInTheDocument();
    expect(within(byTitle("Draft job")).getByRole("link", { name: /Edit/ })).toHaveAttribute("href", `/employer/jobs/${draft.id}`);
    expect(within(byTitle("Open job")).getByText("Published")).toBeInTheDocument();
    expect(byTitle("Open job")).toHaveTextContent(/Nairobi/);
    expect(byTitle("Open job")).toHaveTextContent(/Up to KES 60,000/);
    expect(byTitle("Open job")).toHaveTextContent(/0 applicants/);
    expect(byTitle("Open job")).toHaveTextContent(/Created \d{1,2} \w{3} 2026/);
    expect(within(byTitle("Open job")).getByRole("button", { name: "Close Open job" })).toBeInTheDocument();
    expect(within(byTitle("Shut job")).getByText("Closed")).toBeInTheDocument();
    expect(within(byTitle("Shut job")).getByRole("link", { name: /View/ })).toBeInTheDocument();
    expect(within(byTitle("Shut job")).queryByRole("button")).not.toBeInTheDocument();
    // Newest first.
    expect(cards.map((c) => within(c).getAllByRole("heading")[0].textContent)).toEqual(["Shut job", "Open job", "Draft job"]);
  });

  it("Publish asks first; Cancel and Escape change nothing; Yes publishes and the row updates", async () => {
    const api = await setup();
    await api.createJob({ title: "Draft job", description: "Real text." });
    wrap(<JobsPage />);
    const u = userEvent.setup();
    const open = await screen.findByRole("button", { name: "Publish Draft job" });
    await u.click(open);
    const group = screen.getByRole("group", { name: "Publish Draft job?" });
    expect(within(group).getByRole("button", { name: "Yes, publish" })).toHaveFocus();
    await u.click(within(group).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: /Publish|Close/ })).not.toBeInTheDocument();
    expect((await api.listJobs()).items[0].status).toBe("draft");
    await u.click(screen.getByRole("button", { name: "Publish Draft job" }));
    await u.keyboard("{Escape}");
    expect(screen.queryByRole("group", { name: /Publish|Close/ })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Publish Draft job" })).toHaveFocus());
    await u.click(screen.getByRole("button", { name: "Publish Draft job" }));
    await u.click(screen.getByRole("button", { name: "Yes, publish" }));
    expect(await screen.findByText("Published")).toBeInTheDocument();
    expect((await api.listJobs()).items[0].status).toBe("open");
    expect(screen.getByRole("button", { name: "Close Draft job" })).toBeInTheDocument();
  });

  it("Publish from the list does not publish a job that has no description or still says [add detail]", async () => {
    const api = await setup();
    await api.createJob({ title: "Bare job" });
    await api.createJob({ title: "Gappy job", description: "Hours: [add detail]" });
    wrap(<JobsPage />);
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: "Publish Bare job" }));
    await u.click(screen.getByRole("button", { name: "Yes, publish" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("no description yet");
    await u.click(screen.getByRole("button", { name: "Publish Gappy job" }));
    await u.click(screen.getByRole("button", { name: "Yes, publish" }));
    await waitFor(() => expect(screen.getAllByRole("alert").some((a) => /still says “\[add detail\]” in description/.test(a.textContent ?? ""))).toBe(true));
    expect((await api.listJobs()).items.every((j) => j.status === "draft")).toBe(true);
  });

  it("Close asks first and says it cannot be undone; Yes closes", async () => {
    const api = await setup();
    const made = await api.createJob(FULL);
    await api.publishJob(made.id);
    wrap(<JobsPage />);
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: "Close Shop supervisor" }));
    const group = screen.getByRole("group", { name: "Close Shop supervisor?" });
    expect(group).toHaveTextContent(/can’t be opened again/);
    await u.click(within(group).getByRole("button", { name: "Yes, close it" }));
    expect(await screen.findByText("Closed")).toBeInTheDocument();
    expect((await api.getJob(made.id)).status).toBe("closed");
  });

  it("when the API refuses (409: already closed elsewhere) the row says so and reads the list again", async () => {
    const listJobs = vi
      .fn()
      .mockResolvedValueOnce({ items: [{ ...job({ status: "open" }), description: undefined }], next_cursor: null })
      .mockResolvedValue({ items: [{ ...job({ status: "closed" }), description: undefined }], next_cursor: null });
    const closeJob = vi.fn().mockRejectedValue(new ApiError(409, "conflict", "x"));
    stub({ listJobs, closeJob });
    wrap(<JobsPage />);
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: "Close Cashier" }));
    await u.click(screen.getByRole("button", { name: "Yes, close it" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("not published any more");
    await waitFor(() => expect(screen.getByText("Closed")).toBeInTheDocument());
  });

  it("when the API cannot be reached the row says nothing was changed", async () => {
    const closeJob = vi.fn().mockRejectedValue(new ApiError(0, "network_error", "x"));
    stub({ listJobs: async () => ({ items: [{ ...job({ status: "open" }) }], next_cursor: null }), closeJob });
    wrap(<JobsPage />);
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: "Close Cashier" }));
    await u.click(screen.getByRole("button", { name: "Yes, close it" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn’t reach Apptitude, so we didn’t close this job/);
    expect(screen.getByText("Published")).toBeInTheDocument();
  });

  it("Show more follows the cursor", async () => {
    const listJobs = vi
      .fn()
      .mockResolvedValueOnce({ items: [job({ id: "a", title: "First" })], next_cursor: "c1" })
      .mockResolvedValueOnce({ items: [job({ id: "b", title: "Second" })], next_cursor: null });
    stub({ listJobs });
    wrap(<JobsPage />);
    await screen.findByText("First");
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByText("Second")).toBeInTheDocument();
    expect(listJobs).toHaveBeenLastCalledWith("c1");
  });
});

describe("job form: validation and save", () => {
  it("Save draft with no title shows the message under the field and sends nothing", async () => {
    const createJob = vi.fn();
    stub({ createJob });
    wrap(<JobFormPage id={null} />);
    await userEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByText("Enter a job title.")).toBeInTheDocument();
    expect(screen.getByLabelText("Job title")).toHaveAttribute("aria-invalid", "true");
    expect(createJob).not.toHaveBeenCalled();
  });

  it("shows clear messages for years, pay and skills", async () => {
    stub({ createJob: vi.fn() });
    wrap(<JobFormPage id={null} />);
    const u = userEvent.setup();
    await u.type(screen.getByLabelText("Job title"), "Cashier");
    await u.type(screen.getByLabelText("Years of experience, at least"), "61");
    await u.type(screen.getByLabelText("Most you can pay a month (KES)"), "lots");
    await u.click(screen.getByRole("button", { name: "Add a skill" }));
    await u.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByText("Enter a number from 0 to 60, with at most one decimal.")).toBeInTheDocument();
    expect(screen.getByText(/Enter a whole amount in shillings from 0 to 10,000,000/)).toBeInTheDocument();
    expect(screen.getByText("Name the skill, or remove this row.")).toBeInTheDocument();
  });

  it("Save draft sends exactly the contract body, then the form says saved and the address becomes the job's", async () => {
    const created = job({ id: "new-1", title: "Cashier", description: "Handle the till.", location: "Nairobi", min_experience_years: 2.5, salary_max: 45000, skills: [{ name: "excel", min_years: 1 }] });
    const createJob = vi.fn().mockResolvedValue(created);
    stub({ createJob });
    wrap(<JobFormPage id={null} />);
    const u = userEvent.setup();
    await u.type(screen.getByLabelText("Job title"), " Cashier ");
    await u.type(screen.getByLabelText("Place"), "Nairobi");
    await u.type(screen.getByLabelText("Description"), "Handle the till.");
    await u.type(screen.getByLabelText("Years of experience, at least"), "2.5");
    await u.type(screen.getByLabelText("Most you can pay a month (KES)"), "45,000");
    await u.click(screen.getByRole("button", { name: "Add a skill" }));
    await u.type(screen.getByLabelText("Skill 1"), "Excel");
    await u.type(screen.getAllByLabelText("Years")[0], "1");
    await u.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() =>
      expect(createJob).toHaveBeenCalledWith({
        title: "Cashier",
        description: "Handle the till.",
        location: "Nairobi",
        min_experience_years: 2.5,
        salary_max: 45000,
        skills: [{ name: "excel", min_years: 1 }],
      }),
    );
    expect(await screen.findByText("Draft saved.")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/employer/jobs/new-1");
    expect(screen.getByText("Draft")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Edit job");
  });

  it("the API's field errors (422) land under the matching fields and the form keeps what was typed", async () => {
    const createJob = vi.fn().mockRejectedValue(new ApiError(422, "validation_error", "Please fix.", { title: "Enter a job title.", salary_max: "Enter a whole amount.", skills: "Each skill can be listed only once." }));
    stub({ createJob });
    wrap(<JobFormPage id={null} />);
    const u = userEvent.setup();
    await u.type(screen.getByLabelText("Job title"), "Cashier");
    await u.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByText("Enter a whole amount.")).toBeInTheDocument();
    expect(screen.getByText("Each skill can be listed only once.")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("check the highlighted fields");
    expect(screen.getByLabelText("Job title")).toHaveValue("Cashier");
  });

  it("opens a saved job for editing, replaces it with PUT, and says changes are saved", async () => {
    const api = await setup();
    const made = await api.createJob({ ...FULL, title: "Old title" });
    wrap(<JobFormPage id={made.id} />);
    const title = await screen.findByLabelText("Job title");
    expect(title).toHaveValue("Old title");
    expect(screen.getByLabelText("Skill 1")).toHaveValue("excel");
    await userEvent.clear(title);
    await userEvent.type(title, "New title");
    await userEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByText("Draft saved.")).toBeInTheDocument();
    expect((await api.getJob(made.id)).title).toBe("New title");
  });

  it("loading, not found and error states of the edit page", async () => {
    stub({ getJob: () => new Promise(() => {}) });
    wrap(<JobFormPage id="x" />);
    expect(screen.getByRole("status", { name: "Loading the job" })).toBeInTheDocument();
    cleanup();
    stub({ getJob: vi.fn().mockRejectedValue(new ApiError(404, "not_found", "x")) });
    wrap(<JobFormPage id="x" />);
    expect(await screen.findByText("We couldn’t find this job")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to your jobs" })).toHaveAttribute("href", "/employer/jobs");
    cleanup();
    const getJob = vi.fn().mockRejectedValueOnce(new ApiError(0, "network_error", "x")).mockResolvedValue(job());
    stub({ getJob });
    wrap(<JobFormPage id="x" />);
    expect(await screen.findByText("We couldn’t load this job")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText("Job title")).toHaveValue("Cashier");
  });
});

describe("job form: publish and close", () => {
  it("Publish asks first, saves, publishes and goes to the list", async () => {
    const api = await setup();
    wrap(<JobFormPage id={null} />);
    const u = userEvent.setup();
    await u.type(screen.getByLabelText("Job title"), "Cashier");
    await u.type(screen.getByLabelText("Description"), "Handle the till.");
    await u.click(screen.getByRole("button", { name: "Publish" }));
    const group = screen.getByRole("group", { name: "Publish this job?" });
    expect(within(group).getByRole("button", { name: "Yes, publish" })).toHaveFocus();
    expect((await api.listJobs()).items).toHaveLength(0);
    await u.click(within(group).getByRole("button", { name: "Yes, publish" }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/employer/jobs"));
    const [only] = (await api.listJobs()).items;
    expect(only).toMatchObject({ title: "Cashier", status: "open" });
  });

  it("Publish with no description says so under the field and does not ask", async () => {
    stub({ createJob: vi.fn() });
    wrap(<JobFormPage id={null} />);
    await userEvent.type(screen.getByLabelText("Job title"), "Cashier");
    await userEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect(await screen.findByText("Add a description before publishing.")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: /Publish|Close/ })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Description")).toHaveFocus();
  });

  it("Cancel and Escape leave the confirm step and put focus back on Publish", async () => {
    stub({});
    wrap(<JobFormPage id={null} />);
    const u = userEvent.setup();
    await u.type(screen.getByLabelText("Job title"), "Cashier");
    await u.type(screen.getByLabelText("Description"), "Text.");
    await u.click(screen.getByRole("button", { name: "Publish" }));
    await u.keyboard("{Escape}");
    expect(screen.queryByRole("group", { name: /Publish|Close/ })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Publish" })).toHaveFocus());
    await u.click(screen.getByRole("button", { name: "Publish" }));
    await u.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: /Publish|Close/ })).not.toBeInTheDocument();
  });

  it("the API refusing to publish (409) says why, refreshes the job and keeps the form", async () => {
    const saved = job({ id: "j9", title: "Cashier" });
    stub({
      createJob: vi.fn().mockResolvedValue(saved),
      publishJob: vi.fn().mockRejectedValue(new ApiError(409, "conflict", "x")),
      getJob: vi.fn().mockResolvedValue({ ...saved, status: "closed" }),
    });
    wrap(<JobFormPage id={null} />);
    const u = userEvent.setup();
    await u.type(screen.getByLabelText("Job title"), "Cashier");
    await u.type(screen.getByLabelText("Description"), "Handle the till.");
    await u.click(screen.getByRole("button", { name: "Publish" }));
    await u.click(screen.getByRole("button", { name: "Yes, publish" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already published or closed");
    expect(nav.push).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByText("Closed")).toBeInTheDocument());
  });

  it("the API's 422 on publish puts the message under the field", async () => {
    const saved = job({ id: "j9" });
    stub({
      createJob: vi.fn().mockResolvedValue(saved),
      publishJob: vi.fn().mockRejectedValue(new ApiError(422, "validation_error", "x", { description: "Add a description before publishing." })),
    });
    wrap(<JobFormPage id={null} />);
    const u = userEvent.setup();
    await u.type(screen.getByLabelText("Job title"), "Cashier");
    await u.type(screen.getByLabelText("Description"), "Text.");
    await u.click(screen.getByRole("button", { name: "Publish" }));
    await u.click(screen.getByRole("button", { name: "Yes, publish" }));
    expect(await screen.findByText("Add a description before publishing.")).toBeInTheDocument();
  });

  it("a published job can be saved or closed; Close asks first", async () => {
    const api = await setup();
    const made = await api.createJob(FULL);
    await api.publishJob(made.id);
    wrap(<JobFormPage id={made.id} />);
    const u = userEvent.setup();
    expect(await screen.findByText("Published")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Publish" })).not.toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Close job" }));
    const group = screen.getByRole("group", { name: "Close this job?" });
    expect(group).toHaveTextContent(/can’t be opened again or changed/);
    await u.click(within(group).getByRole("button", { name: "Cancel" }));
    expect((await api.getJob(made.id)).status).toBe("open");
    await u.click(screen.getByRole("button", { name: "Close job" }));
    await u.click(screen.getByRole("button", { name: "Yes, close it" }));
    expect(await screen.findByText("Job closed.")).toBeInTheDocument();
    expect((await api.getJob(made.id)).status).toBe("closed");
  });

  it("a closed job is read only: fields are disabled and there are no action buttons", async () => {
    const api = await setup();
    const made = await api.createJob(FULL);
    await api.publishJob(made.id);
    await api.closeJob(made.id);
    wrap(<JobFormPage id={made.id} />);
    expect(await screen.findByText(/This job is closed, so it can’t be changed/)).toBeInTheDocument();
    expect(screen.getByLabelText("Job title")).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Save|Publish|Close job|Draft with AI/ })).not.toBeInTheDocument();
  });

  it("saving a published job with an empty description is refused by the API with a message on the field", async () => {
    const api = await setup();
    const made = await api.createJob(FULL);
    await api.publishJob(made.id);
    wrap(<JobFormPage id={made.id} />);
    await userEvent.clear(await screen.findByLabelText("Description"));
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("A published job needs a description.")).toBeInTheDocument();
  });
});

const NOTES = async (u: ReturnType<typeof userEvent.setup>) => {
  await u.click(screen.getByRole("button", { name: "Draft with AI" }));
  await u.type(screen.getByLabelText("Job"), "shop supervisor");
  await u.type(screen.getByLabelText("What will they do?"), "Open and close the shop");
};

describe("Draft with AI: the placeholder block", () => {
  it("fills the form from the notes, highlights every [add detail], lists them, and holds Publish", async () => {
    await setup();
    wrap(<JobFormPage id={null} />);
    const u = userEvent.setup();
    await NOTES(u);
    await u.type(screen.getByLabelText("Must-haves (optional)"), "customer service");
    await u.click(screen.getByRole("button", { name: "Write the draft" }));
    expect(await screen.findByText(/Draft filled in below/)).toBeInTheDocument();
    expect(screen.getByLabelText("Job title")).toHaveValue("Shop supervisor");
    expect(screen.getByLabelText("Skill 1")).toHaveValue("customer service");
    // Pay was not mentioned: nothing is filled in.
    expect(screen.getByLabelText("Most you can pay a month (KES)")).toHaveValue("");
    expect(screen.getByLabelText("Years of experience, at least")).toHaveValue("");
    const place = screen.getByLabelText("Place");
    expect(place).toHaveValue("[add detail]");
    expect(place.className).toMatch(/ring-attention/);
    expect(screen.getByLabelText("Description").className).toMatch(/ring-attention/);
    expect(screen.getAllByText(/Needs your detail/)).toHaveLength(2);
    const summary = screen.getByRole("heading", { name: "2 places need your detail" }).closest("section")!;
    expect(within(summary).getByRole("button", { name: "Description" })).toBeInTheDocument();
    expect(within(summary).getByRole("button", { name: "Place" })).toBeInTheDocument();
    await u.click(within(summary).getByRole("button", { name: "Place" }));
    expect(place).toHaveFocus();
    expect(screen.getByRole("button", { name: "Publish" })).toHaveAttribute("aria-disabled", "true");
  });

  it("pressing Publish while a placeholder remains sends nothing, asks nothing, and moves focus to the first gap", async () => {
    const api = await setup();
    const createJob = vi.spyOn(api, "createJob");
    wrap(<JobFormPage id={null} />);
    const u = userEvent.setup();
    await NOTES(u);
    await u.click(screen.getByRole("button", { name: "Write the draft" }));
    await screen.findByText(/Draft filled in below/);
    await u.click(screen.getByRole("button", { name: "Publish" }));
    expect(screen.queryByRole("group", { name: /Publish|Close/ })).not.toBeInTheDocument();
    expect(createJob).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Description")).toHaveFocus();
    expect(screen.getByText(/Publishing is on hold/)).toBeInTheDocument();
    expect((await api.listJobs()).items).toHaveLength(0);
  });

  it("a draft with gaps can still be saved as a draft", async () => {
    const api = await setup();
    wrap(<JobFormPage id={null} />);
    const u = userEvent.setup();
    await NOTES(u);
    await u.click(screen.getByRole("button", { name: "Write the draft" }));
    await screen.findByText(/Draft filled in below/);
    await u.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByText("Draft saved.")).toBeInTheDocument();
    expect((await api.listJobs()).items[0].status).toBe("draft");
  });

  it("once every placeholder is replaced the hold goes and Publish works", async () => {
    const api = await setup();
    wrap(<JobFormPage id={null} />);
    const u = userEvent.setup();
    await NOTES(u);
    await u.click(screen.getByRole("button", { name: "Write the draft" }));
    await screen.findByText(/Draft filled in below/);
    await u.clear(screen.getByLabelText("Place"));
    await u.type(screen.getByLabelText("Place"), "Nairobi");
    const description = screen.getByLabelText("Description") as HTMLTextAreaElement;
    fireEvent.change(description, { target: { value: description.value.replace("[add detail]", "8am to 5pm") } });
    await waitFor(() => expect(screen.queryByRole("heading", { name: /need your detail/ })).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Publish" })).not.toHaveAttribute("aria-disabled");
    await u.click(screen.getByRole("button", { name: "Publish" }));
    await u.click(screen.getByRole("button", { name: "Yes, publish" }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/employer/jobs"));
    expect((await api.listJobs()).items[0]).toMatchObject({ status: "open", location: "Nairobi" });
  });

  it("a published job cannot be saved with a placeholder either", async () => {
    const api = await setup();
    const made = await api.createJob(FULL);
    await api.publishJob(made.id);
    const updateJob = vi.spyOn(api, "updateJob");
    wrap(<JobFormPage id={made.id} />);
    const description = (await screen.findByLabelText("Description")) as HTMLTextAreaElement;
    fireEvent.change(description, { target: { value: "Hours: [add detail]" } });
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(updateJob).not.toHaveBeenCalled();
    expect(description).toHaveFocus();
  });

  it("never fills pay, years or skills the notes did not mention, even if the answer has them", async () => {
    const draft: AiJobDraft = {
      title: "Shop supervisor",
      description: "Run the shop. We offer medical cover.",
      location: "Nairobi",
      min_experience_years: 5,
      salary_max: 90000,
      skills: [{ name: "excel", min_years: 3 }],
      placeholders: [],
      usage: { used_this_month: 1, limit_per_month: 20, remaining: 19 },
    };
    stub({ draftJob: vi.fn().mockResolvedValue(draft) });
    wrap(<JobFormPage id={null} />);
    const u = userEvent.setup();
    await NOTES(u);
    await u.click(screen.getByRole("button", { name: "Write the draft" }));
    await screen.findByText(/Draft filled in below/);
    expect(screen.getByLabelText("Most you can pay a month (KES)")).toHaveValue("");
    expect(screen.getByLabelText("Years of experience, at least")).toHaveValue("");
    expect(screen.queryByLabelText("Skill 1")).not.toBeInTheDocument();
  });

  it("uses the pay and must-haves the notes did mention", async () => {
    await setup();
    wrap(<JobFormPage id={null} />);
    const u = userEvent.setup();
    await NOTES(u);
    await u.type(screen.getByLabelText("Place (optional)"), "Nairobi");
    await u.type(screen.getByLabelText("Must-haves (optional)"), "cash handling, 3 years in retail");
    await u.type(screen.getByLabelText("Pay (optional)"), "KES 40,000 to 60,000");
    await u.click(screen.getByRole("button", { name: "Write the draft" }));
    await screen.findByText(/Draft filled in below/);
    expect(screen.getByLabelText("Most you can pay a month (KES)")).toHaveValue("60000");
    expect(screen.getByLabelText("Years of experience, at least")).toHaveValue("3");
    expect(screen.getByLabelText("Place")).toHaveValue("Nairobi");
  });

  it("warns that a draft replaces what is already typed", async () => {
    await setup();
    wrap(<JobFormPage id={null} />);
    const u = userEvent.setup();
    await u.type(screen.getByLabelText("Job title"), "Cashier");
    await u.click(screen.getByRole("button", { name: "Draft with AI" }));
    expect(screen.getByText(/This replaces the title, description, place, years, pay and skills already in the form/)).toBeInTheDocument();
  });

  it("checks the notes before sending", async () => {
    const draftJob = vi.fn();
    stub({ draftJob });
    wrap(<JobFormPage id={null} />);
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "Draft with AI" }));
    await u.click(screen.getByRole("button", { name: "Write the draft" }));
    expect(await screen.findByText(/Enter the job, for example/)).toBeInTheDocument();
    expect(screen.getByText("Write at least one thing the person will do.")).toBeInTheDocument();
    expect(draftJob).not.toHaveBeenCalled();
  });
});

describe("Draft with AI: every failure state", () => {
  const fail = (error: ApiError) => {
    stub({ draftJob: vi.fn().mockRejectedValue(error) });
    wrap(<JobFormPage id={null} />);
  };
  const run = async () => {
    const u = userEvent.setup();
    await NOTES(u);
    await u.click(screen.getByRole("button", { name: "Write the draft" }));
    return u;
  };

  it("429 allowance used: the server's message plus the wait in words, no retry, the form still works", async () => {
    fail(new ApiError(429, "ai_limit_reached", "You have used all 20 of your job drafts for this month. Your allowance starts again on 01 December 2026.", {}, 22 * 86400));
    await run();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("You have used this month’s drafts");
    expect(alert).toHaveTextContent("01 December 2026");
    expect(alert).toHaveTextContent("That is in about 22 days");
    expect(alert).toHaveTextContent("You can still write the job yourself");
    expect(within(alert).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Job title")).toBeEnabled();
  });

  it("429 busy: one at a time, with Try again", async () => {
    fail(new ApiError(429, "ai_busy", "x", {}, 10));
    await run();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("One at a time");
    expect(within(alert).getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("503 switched off or budget reached: not available, nothing to retry, writing by hand still works", async () => {
    fail(new ApiError(503, "ai_disabled", "The AI helper is switched off at the moment. Please try again later."));
    await run();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Drafting with AI isn’t available right now");
    expect(alert).toHaveTextContent("switched off");
    expect(within(alert).queryByRole("button")).not.toBeInTheDocument();
    cleanup();
    fail(new ApiError(503, "ai_budget_reached", "The AI helper has reached its limit for this month. It will be back next month."));
    await run();
    expect(await screen.findByRole("alert")).toHaveTextContent("reached its limit for this month");
  });

  it("503 busy and 502 failed: try again, and says the allowance was not used", async () => {
    fail(new ApiError(503, "ai_unavailable", "The AI helper is busy or not reachable right now. Please try again in a few minutes."));
    await run();
    let alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The helper is busy");
    expect(alert).toHaveTextContent("did not use any of your allowance");
    cleanup();
    fail(new ApiError(502, "ai_bad_output", "The AI helper did not give a usable answer this time. Please try again."));
    await run();
    alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("That didn’t work this time");
    expect(alert).toHaveTextContent("did not use any of your allowance");
  });

  it("Try again after a 502 sends the notes again and a good answer fills the form", async () => {
    const draft: AiJobDraft = { title: "Shop supervisor", description: "Run it.", location: "Nairobi", min_experience_years: 0, salary_max: null, skills: [], placeholders: [], usage: { used_this_month: 1, limit_per_month: 20, remaining: 19 } };
    const draftJob = vi.fn().mockRejectedValueOnce(new ApiError(502, "ai_error", "The AI helper could not finish this request. Please try again later.")).mockResolvedValue(draft);
    stub({ draftJob });
    wrap(<JobFormPage id={null} />);
    const u = userEvent.setup();
    await NOTES(u);
    await u.click(screen.getByRole("button", { name: "Write the draft" }));
    await u.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/Draft filled in below/)).toBeInTheDocument();
    expect(draftJob).toHaveBeenCalledTimes(2);
    expect(draftJob).toHaveBeenLastCalledWith({ role: "shop supervisor", duties: "Open and close the shop" });
    expect(screen.getByLabelText("Description")).toHaveValue("Run it.");
  });

  it("no connection: says so and offers Try again", async () => {
    fail(new ApiError(0, "network_error", "x"));
    await run();
    expect(await screen.findByRole("alert")).toHaveTextContent("No connection");
  });

  it("while it works: a calm wait screen with a heading, no second h1", async () => {
    stub({ draftJob: () => new Promise(() => {}) });
    wrap(<JobFormPage id={null} />);
    await run();
    expect(await screen.findByRole("heading", { name: "Drafting your job" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText(/Please stay on this page/)).toBeInTheDocument();
  });
});

describe("demo controls", () => {
  it("are not rendered when the app is not in mock mode (aiDemo is null)", async () => {
    await setup();
    wrap(<JobFormPage id={null} />);
    await userEvent.click(screen.getByRole("button", { name: "Draft with AI" }));
    expect(screen.queryByText(/Demo controls/)).not.toBeInTheDocument();
    void demo;
  });
});
