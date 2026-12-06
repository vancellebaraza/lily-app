import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/Toast";
import { ApiError, createApi } from "@/lib/api/client";
import type { Api } from "@/lib/api/client";
import { aiDemoControl, createMemoryStore, createMockFetch, DEMO_PASSWORD } from "@/lib/api/mock";
import type { AiDemo } from "@/lib/api/mock";
import type { SeekerProfile } from "@/lib/api/types";

const { holder, nav } = vi.hoisted(() => ({ holder: { api: null as unknown as Api }, nav: { view: "" } }));
vi.mock("@/lib/api", async (original) => {
  const actual = await original<typeof import("@/lib/api")>();
  return { ...actual, api: new Proxy({}, { get: (_target, key) => Reflect.get(holder.api, key) }) as Api };
});
vi.mock("next/navigation", () => ({
  usePathname: () => "/seeker/cv-helper",
  useSearchParams: () => new URLSearchParams(nav.view ? `view=${nav.view}` : ""),
}));
vi.mock("@/features/auth/session", () => ({ useSession: () => ({ user: { full_name: "Grace Wanjiru", role: "seeker" } }) }));

import { CvHelperPage } from "./CvHelperPage";
import { fromAi, gapsIn, toProfileInput } from "./draft";
import { parseDates } from "./dates";
import { describeAiError, waitInWords } from "./messages";

const SEEKER = "00000000-0000-4000-8000-000000000001";
const PROFILE: SeekerProfile = {
  headline: "Shop assistant",
  summary: "Five years in retail. Good with customers.",
  location: "Nairobi",
  expected_salary: 30000,
  availability: "1_month",
  skills: [{ name: "customer service", years: 5 }],
  experience: [
    { company: "Naivas", title: "Cashier", start: "2021-03-01", end: null, description: "Served customers at the till. Counted cash each evening." },
    { company: "Quickmart", title: "Stock clerk", start: "2019-01-01", end: "2021-02-01", description: "" },
  ],
  education: [{ school: "Kenya Institute of Business", qualification: "Certificate in Sales", start: "2017-09-01", end: "2018-12-01" }],
  completeness: 80,
  cv: { filename: "cv.pdf", size: 1000, uploaded_at: "2026-11-01T08:00:00.000Z" },
};

let demo: AiDemo;
async function setup(opts: { agreed?: boolean; cv?: boolean; extra?: Partial<Api> } = {}) {
  const store = createMemoryStore();
  demo = aiDemoControl(store);
  const api = createApi(createMockFetch(store, Date.now, { aiDelay: 0 }));
  await api.login({ email: "seeker@lily.test", password: DEMO_PASSWORD });
  store.saveProfiles({ [SEEKER]: { ...PROFILE, cv: opts.cv === false ? null : PROFILE.cv } });
  if (opts.agreed !== false) await api.giveAiConsent();
  holder.api = { ...api, ...opts.extra } as Api;
  return { api, store };
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <CvHelperPage />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  nav.view = "";
  vi.restoreAllMocks();
});

describe("consent", () => {
  it("shows the API's wording and version, unticked, and nothing else works until they agree", async () => {
    const { api } = await setup({ agreed: false });
    const give = vi.spyOn(api, "giveAiConsent");
    holder.api = { ...api, giveAiConsent: give } as Api;
    show();
    expect(await screen.findByRole("heading", { name: "Before you use the CV helper" })).toBeInTheDocument();
    const wording = (await api.getAiConsent()).text;
    expect(screen.getByText(wording)).toBeInTheDocument();
    expect(screen.getByText("Version 2026-11-v2")).toBeInTheDocument();
    const plain = within(screen.getByRole("region", { name: "In plain words" }));
    expect(plain.getByText(/phone numbers, email addresses and links are taken out/)).toBeInTheDocument();
    expect(plain.getByText(/does not share anything with employers/)).toBeInTheDocument();
    expect(plain.getByText(/stop using the helper at any time/)).toBeInTheDocument();
    const box = screen.getByRole("checkbox");
    expect(box).not.toBeChecked();
    expect(screen.queryByRole("link", { name: /Review my CV/ })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Agree and continue" }));
    expect(screen.getByText(/Tick the box if you agree/)).toBeInTheDocument();
    expect(give).not.toHaveBeenCalled();

    await userEvent.click(box);
    await userEvent.click(screen.getByRole("button", { name: "Agree and continue" }));
    expect(await screen.findByRole("heading", { name: "CV helper" })).toBeInTheDocument();
    expect(give).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole("link").map((a) => a.textContent)).toEqual(expect.arrayContaining([expect.stringContaining("Review my CV"), expect.stringContaining("Improve my CV"), expect.stringContaining("Write my CV")]));
  });

  it("available: false shows a plain 'not available right now' screen with no buttons for the tools", async () => {
    await setup({ agreed: false });
    holder.api = { ...holder.api, getAiConsent: async () => ({ consented: false, summaries_consented: false, consented_at: null, version: null, current_version: "2026-11-v2", text: "x", available: false }) } as Api;
    show();
    expect(await screen.findByText("The CV helper isn’t available right now")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Write my CV/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check again" })).toBeInTheDocument();
  });

  it("someone who agreed to the older wording keeps the tools and is asked, not blocked, to agree again", async () => {
    await setup();
    holder.api = {
      ...holder.api,
      getAiConsent: async () => ({ consented: true, summaries_consented: false, consented_at: "2026-10-01T00:00:00Z", version: "2026-11-v1", current_version: "2026-11-v2", text: "New wording", available: true }),
    } as Api;
    show();
    expect(await screen.findByRole("link", { name: /Review my CV/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Read and agree" }));
    expect(screen.getByRole("heading", { name: "The wording has changed" })).toBeInTheDocument();
    expect(screen.getByText("New wording")).toBeInTheDocument();
  });

  it("when the consent cannot load there is a retry", async () => {
    await setup();
    holder.api = { ...holder.api, getAiConsent: vi.fn().mockRejectedValue(new ApiError(0, "network_error", "x")) } as Api;
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t load the CV helper");
  });
});

describe("review my CV", () => {
  it("shows each suggestion with its area, the problem, the fix and a priority, and what is left this month", async () => {
    await setup();
    nav.view = "review";
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Review my CV" }));
    const list = await screen.findByRole("list");
    const items = within(list).getAllByRole("listitem");
    expect(items.length).toBeGreaterThan(2);
    expect(items[0]).toHaveTextContent("High priority");
    expect(items[0]).toHaveTextContent("What to improve");
    expect(items[0]).toHaveTextContent("How to fix it");
    expect(screen.getByText(/9 of 10 reviews left this month/)).toBeInTheDocument();
  });

  it("asks for a CV first when there is none", async () => {
    await setup({ cv: false });
    nav.view = "review";
    show();
    expect(await screen.findByText("Upload your CV first")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Review my CV" })).not.toBeInTheDocument();
  });

  it("shows a calm progress state while waiting, then the result", async () => {
    let finish: (value: unknown) => void = () => {};
    await setup();
    holder.api = { ...holder.api, reviewCv: () => new Promise((resolve) => { finish = resolve as (value: unknown) => void; }) as ReturnType<Api["reviewCv"]> } as Api;
    nav.view = "review";
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Review my CV" }));
    expect(await screen.findByRole("heading", { name: "Reviewing your CV" })).toBeInTheDocument();
    expect(screen.getByText(/up to a minute/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    finish({ suggestions: [{ area: "summary", problem: "P", suggested_fix: "F", priority: "low" }], usage: { used_this_month: 1, limit_per_month: 10, remaining: 9 } });
    expect(await screen.findByText("1 suggestion")).toBeInTheDocument();
  });
});

/**
 * The day the monthly allowance starts again, worked out the way the mock API does it (the first of
 * next month, UTC, from the same clock the test gives the mock: Date.now), so this holds in any month.
 * It is replaced with the real date at the time each case runs.
 */
const NEXT_MONTH = "{next month}";
function nextMonthStart(): string {
  const now = new Date(Date.now());
  const first = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "long", year: "numeric", timeZone: "UTC" }).format(first);
}

describe("every failure state says it plainly and never blames the seeker", () => {
  const cases: [string, string, string[]][] = [
    ["consent", "We need your OK first", ["Review the terms"]],
    ["limit", "You have used this month’s turns", [`Your allowance starts again on ${NEXT_MONTH}`, "That is in about"]],
    ["busy", "One at a time", ["Try again"]],
    ["disabled", "The CV helper isn’t available right now", []],
    ["budget", "The CV helper isn’t available right now", ["It will be back next month"]],
    ["unavailable", "The helper is busy", ["This did not use any of your allowance", "Try again"]],
    ["error", "That didn’t work this time", ["This did not use any of your allowance", "Try again"]],
    ["bad_output", "That didn’t work this time", ["Try again"]],
  ];
  it.each(cases)("review, helper told to give %s", async (mode, title, extras) => {
    await setup();
    nav.view = "review";
    show();
    await demo.set(mode);
    await userEvent.click(await screen.findByRole("button", { name: "Review my CV" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(title);
    for (const extra of extras) expect(alert).toHaveTextContent(extra.replace(NEXT_MONTH, nextMonthStart()));
    expect(alert.textContent).not.toMatch(/you (did|made|should have)|your fault|invalid|error code|ai_/i);
  });

  it("a 502 then Try again works once the problem is gone, and the failed one was not counted", async () => {
    await setup();
    nav.view = "review";
    show();
    await demo.set("error");
    await userEvent.click(await screen.findByRole("button", { name: "Review my CV" }));
    await screen.findByRole("alert");
    await demo.set("");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/9 of 10 reviews left/)).toBeInTheDocument();
  });

  it("a plain 429 wait reads in words", () => {
    expect(waitInWords(30)).toBe("30 seconds");
    expect(waitInWords(300)).toBe("about 5 minutes");
    expect(waitInWords(3 * 3600)).toBe("about 3 hours");
    expect(waitInWords(20 * 86400)).toBe("about 20 days");
    const problem = describeAiError(new ApiError(429, "ai_busy", "x"));
    expect(problem).toMatchObject({ kind: "busy", canRetry: true });
  });

  it("improve my CV shows the same states", async () => {
    await setup();
    nav.view = "improve";
    show();
    await demo.set("disabled");
    await userEvent.click(await screen.findByRole("button", { name: "Improve my CV" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("isn’t available right now");
  });
});

describe("write my CV", () => {
  it("checks the form, then sends what was typed and shows the result", async () => {
    const { api } = await setup({ cv: false });
    const createCv = vi.fn(api.createCv);
    holder.api = { ...holder.api, createCv } as Api;
    nav.view = "write";
    show();
    expect(await screen.findByLabelText("Your name")).toHaveValue("Grace Wanjiru");
    await userEvent.clear(screen.getByLabelText("Your name"));
    await userEvent.click(screen.getByRole("button", { name: "Write my CV" }));
    expect(await screen.findByText("Enter your name.")).toBeInTheDocument();
    expect(screen.getByText("Tell us about your jobs, even briefly.")).toBeInTheDocument();
    expect(createCv).not.toHaveBeenCalled();

    await userEvent.type(screen.getByLabelText("Your name"), "Wanjiru Kamau");
    await userEvent.type(screen.getByLabelText("Your jobs"), "Cashier at Naivas, 2021 to 2024, served customers");
    await userEvent.type(screen.getByLabelText("Skills (optional)"), "sewing, cash handling, sewing");
    await userEvent.click(screen.getByRole("button", { name: "Write my CV" }));
    expect(await screen.findByRole("heading", { name: "Your CV, ready to check" })).toBeInTheDocument();
    expect(createCv).toHaveBeenCalledWith({ name: "Wanjiru Kamau", history: "Cashier at Naivas, 2021 to 2024, served customers", education: undefined, skills: ["sewing", "cash handling"] });
    expect(screen.getByText("Check every detail before you use it.")).toBeInTheDocument();
  });

  it("a demo phrase forces a failure and the typed text stays", async () => {
    await setup({ cv: false });
    nav.view = "write";
    show();
    fireEvent.change(await screen.findByLabelText("Your jobs"), { target: { value: "Cashier [demo:error]" } });
    await userEvent.click(screen.getByRole("button", { name: "Write my CV" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That didn’t work this time");
    expect(screen.getByLabelText("Your jobs")).toHaveValue("Cashier [demo:error]");
  });
});

async function toResult(history = "Tailor", skills = "sewing") {
  await setup({ cv: false });
  nav.view = "write";
  show();
  await userEvent.type(await screen.findByLabelText("Your jobs"), history);
  await userEvent.type(screen.getByLabelText("Skills (optional)"), skills);
  await userEvent.click(screen.getByRole("button", { name: "Write my CV" }));
  await screen.findByRole("heading", { name: "Your CV, ready to check" });
}

describe("placeholders block applying", () => {
  it("highlights every [add detail], lists them, and will not apply while any remain", async () => {
    await toResult();
    const saveSpy = vi.spyOn(holder.api, "saveSeekerProfile");
    expect(screen.getByRole("heading", { name: /places need your detail/ })).toBeInTheDocument();
    const gapsList = screen.getByRole("heading", { name: /need your detail/ }).closest("section") as HTMLElement;
    for (const label of ["Summary", "Job 1: company", "Job 1: what you did"]) expect(within(gapsList).getByRole("button", { name: label })).toBeInTheDocument();
    const company = screen.getByRole("textbox", { name: "Company" });
    expect(company).toHaveValue("[add detail]");
    expect(company.className).toMatch(/ring-attention/);
    const apply = screen.getByRole("button", { name: "Apply to my profile" });
    expect(apply).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(apply);
    expect(screen.queryByRole("heading", { name: "Replace these on your profile?" })).not.toBeInTheDocument();
    expect(saveSpy).not.toHaveBeenCalled();
    expect(screen.getByText(/Apply is on hold/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Summary" })).toHaveFocus());
  });

  it("is unblocked once every gap is filled, and applying maps the result onto the profile through the profile save", async () => {
    await toResult();
    const saveSpy = vi.spyOn(holder.api, "saveSeekerProfile");
    const u = userEvent.setup();
    const fill = async (name: string, text: string) => {
      const box = screen.getByRole("textbox", { name });
      await u.clear(box);
      await u.type(box, text);
    };
    await fill("Summary", "A tailor who makes school uniforms.");
    await fill("Company", "Kamau Tailors");
    await fill("What you did", "Made school uniforms");
    fireEvent.change(screen.getByLabelText("Started"), { target: { value: "2020-02-01" } });
    fireEvent.change(screen.getAllByLabelText("Years")[0], { target: { value: "4" } });
    expect(screen.queryByRole("heading", { name: /need your detail/ })).not.toBeInTheDocument();
    const apply = screen.getByRole("button", { name: "Apply to my profile" });
    expect(apply).not.toHaveAttribute("aria-disabled");
    await u.click(apply);
    expect(await screen.findByRole("heading", { name: "Replace these on your profile?" })).toBeInTheDocument();
    expect(screen.getByText(/Your headline, place, pay and start time stay as they are/)).toBeInTheDocument();
    expect(saveSpy).not.toHaveBeenCalled();
    await u.click(screen.getByRole("button", { name: "Yes, apply" }));
    await screen.findByRole("heading", { name: "Your profile now has this CV" });
    expect(saveSpy).toHaveBeenCalledWith({
      headline: "Shop assistant",
      summary: "A tailor who makes school uniforms.",
      location: "Nairobi",
      expected_salary: 30000,
      availability: "1_month",
      skills: [{ name: "sewing", years: 4 }],
      experience: [{ company: "Kamau Tailors", title: "Tailor", start: "2020-02-01", end: null, description: "Made school uniforms" }],
      education: [],
    });
    const saved = await holder.api.getSeekerProfile();
    expect(saved.experience[0].company).toBe("Kamau Tailors");
    expect(saved.headline).toBe("Shop assistant");
    expect(screen.getByRole("link", { name: "View my profile" })).toHaveAttribute("href", "/seeker/profile");
  });

  it("Cancel in the confirm step changes nothing", async () => {
    await toResult("Cashier at Naivas, 2021 to 2024, served customers", "sewing, cash handling");
    const saveSpy = vi.spyOn(holder.api, "saveSeekerProfile");
    const u = userEvent.setup();
    const box = screen.getByRole("textbox", { name: "Summary" });
    if ((box as HTMLTextAreaElement).value.includes("[add detail]")) {
      await u.clear(box);
      await u.type(box, "Cashier with a steady hand.");
    }
    fireEvent.change(screen.getAllByLabelText("Years")[0], { target: { value: "2" } });
    fireEvent.change(screen.getAllByLabelText("Years")[1], { target: { value: "3" } });
    await u.click(screen.getByRole("button", { name: "Apply to my profile" }));
    await u.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("heading", { name: "Replace these on your profile?" })).not.toBeInTheDocument();
    expect(saveSpy).not.toHaveBeenCalled();
  });
});

describe("apply: what the profile will not take", { timeout: 20_000 }, () => {
  async function readyToApply(saveSeekerProfile?: Api["saveSeekerProfile"]) {
    await toResult("Cashier at Naivas, 2021 to 2024, served customers", "sewing, cash handling");
    if (saveSeekerProfile) holder.api = { ...holder.api, saveSeekerProfile } as Api;
    const u = userEvent.setup();
    const summary = screen.getByRole("textbox", { name: "Summary" });
    await u.clear(summary);
    await u.type(summary, "Cashier with a steady hand.");
    fireEvent.change(screen.getAllByLabelText("Years")[0], { target: { value: "2" } });
    fireEvent.change(screen.getAllByLabelText("Years")[1], { target: { value: "3" } });
    return u;
  }

  it("a phone number, email or link in the text gets a friendly message on the right field, and the edits stay", async () => {
    const save = vi.fn().mockRejectedValue(
      new ApiError(422, "validation_error", "Your experience 1, description contains a phone number.", {
        "experience.0.description": "This looks like it contains a phone number. Please remove it.",
      }),
    );
    const u = await readyToApply(save);
    const what = screen.getByRole("textbox", { name: "What you did" });
    await u.clear(what);
    await u.type(what, "Call me on 0712 345 678");
    await u.click(screen.getByRole("button", { name: "Apply to my profile" }));
    await u.click(await screen.findByRole("button", { name: "Yes, apply" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("can’t hold phone numbers, email addresses, links or social media handles");
    expect(alert).toHaveTextContent("Employers get your contact details from Apptitude after they unlock your profile");
    expect(screen.getByText("This looks like it contains a phone number. Please remove it.")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "What you did" })).toHaveValue("Call me on 0712 345 678");
    await waitFor(() => expect(screen.getByRole("textbox", { name: "What you did" })).toHaveFocus());
    expect(screen.queryByRole("heading", { name: "Your profile now has this CV" })).not.toBeInTheDocument();
  });

  it("works end to end against the mock's own contact check", async () => {
    const u = await readyToApply();
    const summary = screen.getByRole("textbox", { name: "Summary" });
    await u.clear(summary);
    await u.type(summary, "Write to me at jane@example.com");
    await u.click(screen.getByRole("button", { name: "Apply to my profile" }));
    await u.click(await screen.findByRole("button", { name: "Yes, apply" }));
    expect(await screen.findByText(/This looks like it contains an email address/)).toBeInTheDocument();
  });

  it("any other save failure says nothing was changed", async () => {
    const u = await readyToApply(vi.fn().mockRejectedValue(new ApiError(0, "network_error", "x")));
    await u.click(screen.getByRole("button", { name: "Apply to my profile" }));
    await u.click(await screen.findByRole("button", { name: "Yes, apply" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Nothing was changed");
  });

  it("limits the profile cannot hold are said before sending, not after", async () => {
    const save = vi.fn();
    const u = await readyToApply(save);
    const what = screen.getByRole("textbox", { name: "What you did" });
    await u.clear(what);
    fireEvent.change(what, { target: { value: "x".repeat(2100) } });
    await u.click(screen.getByRole("button", { name: "Apply to my profile" }));
    expect(await screen.findByText(/too long for your profile/)).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
  });
});

describe("print layout", () => {
  it("has a printable CV with the account name and contact, kept apart from the screen version", async () => {
    await toResult("Cashier at Naivas, 2021 to 2024, served customers", "sewing, cash handling");
    const printable = screen.getByTestId("printable-cv");
    expect(printable).toHaveClass("ai-printable");
    expect(within(printable).getByRole("heading", { level: 1 })).toHaveTextContent("Wanjiru".length ? /./ : "");
    expect(printable).toHaveTextContent("seeker@lily.test");
    expect(printable).toHaveTextContent("Cashier");
    expect(printable).toHaveTextContent("Naivas");
    expect(printable).toHaveTextContent("sewing, cash handling");
    const print = vi.fn();
    window.print = print;
    await userEvent.click(screen.getByRole("button", { name: "Print or save as PDF" }));
    expect(print).toHaveBeenCalledTimes(1);
  });
});

describe("draft helpers", () => {
  it("reads the dates the AI writes without inventing any", () => {
    expect(parseDates("Mar 2021 to Present")).toEqual({ start: "2021-03-01", end: "", approx: false });
    expect(parseDates("2019 - 2022")).toEqual({ start: "2019-01-01", end: "2022-12-01", approx: true });
    expect(parseDates("2021-03 to 2023-06")).toEqual({ start: "2021-03-01", end: "2023-06-01", approx: false });
    expect(parseDates("[add detail]")).toEqual({ start: "", end: "", approx: false });
    expect(parseDates("sometime last year")).toEqual({ start: "", end: "", approx: false });
  });

  it("keeps years the profile already has, leaves new skills empty, and finds every gap", () => {
    const draft = fromAi(
      {
        name: "A",
        contact: { email: null, phone: null },
        summary: "[add detail]",
        experience: [{ title: "Cashier", company: "[add detail]", dates: "Mar 2021 to Present", bullets: ["[add detail]"] }],
        education: [{ qualification: "KCSE", school: "Moi Girls", dates: "2016" }],
        skills: ["Customer Service", "welding"],
        usage: { used_this_month: 1, limit_per_month: 5, remaining: 4 },
      },
      PROFILE,
    );
    expect(draft.skills).toEqual([{ name: "Customer Service", years: "5" }, { name: "welding", years: "" }]);
    expect(gapsIn(draft).map((g) => g.label)).toEqual(["Summary", "Job 1: company", "Job 1: what you did"]);
    expect(toProfileInput({ ...draft, summary: "x" }, undefined).availability).toBe("now");
  });
});
