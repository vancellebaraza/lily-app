import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, createApi } from "@/lib/api/client";
import type { Api } from "@/lib/api/client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "@/lib/api/mock";
import { formFromQuery, paramsFromForm, queryFromForm } from "./filters";

const { holder, nav } = vi.hoisted(() => ({
  holder: { api: null as unknown as Api },
  nav: { query: "", push: null as unknown as (url: string) => void },
}));
vi.mock("@/lib/api", async (original) => {
  const actual = await original<typeof import("@/lib/api")>();
  return { ...actual, api: new Proxy({}, { get: (_target, key) => Reflect.get(holder.api, key) }) as Api };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: (url: string) => nav.push(url) }),
  usePathname: () => "/employer/talent",
  useSearchParams: () => new URLSearchParams(nav.query),
}));

import { TalentSearchPage } from "./TalentSearchPage";

async function realApi() {
  const api = createApi(createMockFetch(createMemoryStore(), Date.now, { aiDelay: 0 }));
  await api.login({ email: "employer@lily.test", password: DEMO_PASSWORD });
  return api;
}
function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TalentSearchPage />
    </QueryClientProvider>,
  );
}
afterEach(() => {
  cleanup();
  nav.query = "";
  vi.restoreAllMocks();
});

const published = async (api: Api, title: string, skill = "excel", location = "") => {
  const made = await api.createJob({ title, description: "Text.", location, skills: [{ name: skill, min_years: 0 }] });
  await api.publishJob(made.id);
  return made;
};

describe("find talent: the job picker", () => {
  it("lists only published jobs; drafts and closed jobs are not offered", async () => {
    const api = await realApi();
    await published(api, "Bookkeeper");
    await api.createJob({ title: "Only a draft", description: "x" });
    const shut = await published(api, "Closed one");
    await api.closeJob(shut.id);
    holder.api = api;
    nav.push = vi.fn();
    show();
    const select = await screen.findByLabelText("Match to one of your jobs");
    await waitFor(() => expect(within(select).getAllByRole("option")).toHaveLength(2));
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual(["No job: use the filters below", "Bookkeeper"]);
  });

  it("choosing a job and pressing Search writes job into the address", async () => {
    const api = await realApi();
    const made = await published(api, "Bookkeeper");
    holder.api = api;
    const push = vi.fn();
    nav.push = push;
    show();
    const u = userEvent.setup();
    const select = await screen.findByLabelText("Match to one of your jobs");
    await waitFor(() => expect(within(select).getAllByRole("option")).toHaveLength(2));
    await u.selectOptions(select, made.id);
    await u.click(screen.getByRole("button", { name: "Search" }));
    expect(push).toHaveBeenCalledWith(`/employer/talent?job=${made.id}`);
  });

  it("with a job in the address the search passes job_id and results are matched to that job", async () => {
    const api = await realApi();
    const made = await published(api, "Bookkeeper", "excel");
    const search = vi.spyOn(api, "searchCandidates");
    holder.api = api;
    nav.query = `job=${made.id}`;
    show();
    const cards = await screen.findAllByRole("article");
    expect(search).toHaveBeenCalledWith({ job_id: made.id }, null);
    expect(await screen.findByText(/Matched to/)).toHaveTextContent("Matched to Bookkeeper.");
    // The reasons are in terms of the job's own skills, as if they had been asked for.
    expect(within(cards[0]).getByText(/Has the skill you asked for: excel/)).toBeInTheDocument();
    expect(cards.length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Match to one of your jobs")).toHaveValue(made.id);
  });

  it("filters typed with a job go along and win over the job", async () => {
    const api = await realApi();
    const made = await published(api, "Bookkeeper");
    const search = vi.spyOn(api, "searchCandidates");
    holder.api = api;
    nav.query = `job=${made.id}&skills=python`;
    show();
    await screen.findAllByRole("article");
    expect(search).toHaveBeenCalledWith({ job_id: made.id, skills: ["python"] }, null);
  });

  it("no job chosen: the search works exactly as before and sends no job_id", async () => {
    const api = await realApi();
    await published(api, "Bookkeeper");
    const search = vi.spyOn(api, "searchCandidates");
    holder.api = api;
    show();
    expect((await screen.findAllByRole("article")).length).toBeGreaterThan(5);
    expect(search).toHaveBeenCalledWith({}, null);
    expect(screen.getByLabelText("Match to one of your jobs")).toHaveValue("");
  });

  it("a job in the address that is not published any more is left out, and the page says so", async () => {
    const api = await realApi();
    const shut = await published(api, "Closed one");
    await api.closeJob(shut.id);
    const search = vi.spyOn(api, "searchCandidates");
    holder.api = api;
    nav.query = `job=${shut.id}`;
    show();
    expect(await screen.findByText(/not published any more/)).toBeInTheDocument();
    expect((await screen.findAllByRole("article")).length).toBeGreaterThan(5);
    expect(search).toHaveBeenCalledWith({}, null);
  });

  it("no published jobs: a short note with a link, and the filters still work", async () => {
    const api = await realApi();
    await api.createJob({ title: "Draft", description: "x" });
    holder.api = api;
    show();
    expect(await screen.findByText(/You have no published jobs yet/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Publish a job" })).toHaveAttribute("href", "/employer/jobs");
    expect(screen.queryByLabelText("Match to one of your jobs")).not.toBeInTheDocument();
    expect((await screen.findAllByRole("article")).length).toBeGreaterThan(5);
  });

  it("the jobs failing to load does not stop the search, and can be reloaded", async () => {
    const api = await realApi();
    await published(api, "Bookkeeper");
    const real = api.listAllJobs.bind(api);
    const listAllJobs = vi.fn().mockRejectedValueOnce(new ApiError(0, "network_error", "x")).mockImplementation(real);
    holder.api = { ...api, searchCandidates: api.searchCandidates, listAllJobs } as unknown as Api;
    show();
    expect(await screen.findByText("Matching to a job isn’t available right now")).toBeInTheDocument();
    expect((await screen.findAllByRole("article")).length).toBeGreaterThan(5);
    await userEvent.click(screen.getByRole("button", { name: "Reload my jobs" }));
    expect(await screen.findByLabelText("Match to one of your jobs")).toBeInTheDocument();
  });

  it("while the jobs load the picker says so and is disabled", async () => {
    const api = await realApi();
    holder.api = { ...api, searchCandidates: api.searchCandidates, listAllJobs: () => new Promise(() => {}) } as unknown as Api;
    show();
    const select = await screen.findByLabelText("Match to one of your jobs");
    expect(select).toBeDisabled();
    expect(within(select).getByRole("option")).toHaveTextContent("Loading your jobs…");
  });

  it("the API saying the job is not found (404) is a plain message, not a crash", async () => {
    const api = await realApi();
    const made = await published(api, "Bookkeeper");
    holder.api = {
      ...api,
      listAllJobs: api.listAllJobs,
      getJob: api.getJob,
      searchCandidates: vi.fn().mockRejectedValue(new ApiError(404, "not_found", "x")),
    } as unknown as Api;
    nav.query = `job=${made.id}`;
    show();
    expect(await screen.findByText(/couldn’t find that job/)).toBeInTheDocument();
  });

  it("the candidate link keeps the job so Back returns to the same matched search", async () => {
    const api = await realApi();
    const made = await published(api, "Bookkeeper");
    holder.api = api;
    nav.query = `job=${made.id}`;
    show();
    const cards = await screen.findAllByRole("article");
    expect(within(cards[0]).getByRole("link", { name: /View profile/ })).toHaveAttribute("href", expect.stringContaining(`from=job%3D${made.id}`));
  });
});

describe("filters with a job", () => {
  it("reads, writes and sends job_id; nothing when there is none", () => {
    const form = formFromQuery(new URLSearchParams("job=abc&skills=excel"));
    expect(form.job).toBe("abc");
    expect(queryFromForm(form)).toBe("job=abc&skills=excel");
    expect(paramsFromForm(form)).toEqual({ job_id: "abc", skills: ["excel"] });
    expect(paramsFromForm(formFromQuery(new URLSearchParams("")))).toEqual({});
    expect(queryFromForm(formFromQuery(new URLSearchParams("")))).toBe("");
  });
});
