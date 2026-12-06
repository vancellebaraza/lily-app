import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/client";
import type { SeekerProfile } from "@/lib/api/types";

const { saveSeekerProfile, show } = vi.hoisted(() => ({ saveSeekerProfile: vi.fn(), show: vi.fn() }));

vi.mock("@/lib/api", async () => {
  const client = await import("@/lib/api/client");
  return { ApiError: client.ApiError, api: { saveSeekerProfile } };
});
vi.mock("@/components/ui/Toast", () => ({ useToast: () => ({ show }) }));

import { ProfileEditor } from "./ProfileEditor";
import { LEAVE_WARNING } from "./useUnsavedChanges";

const blank: SeekerProfile = {
  headline: "",
  summary: "",
  location: "",
  expected_salary: null,
  availability: "now",
  skills: [],
  experience: [],
  education: [],
  completeness: 5,
  cv: null,
};

function renderEditor(profile: SeekerProfile = blank, name = "Wanjiru Kamau") {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <ProfileEditor profile={profile} name={name} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("ProfileEditor", () => {
  it("shows the server's completeness as a meter with a plain sentence", () => {
    renderEditor({ ...blank, completeness: 35 });
    const meter = screen.getByRole("meter", { name: "Profile completeness" });
    expect(meter).toHaveAttribute("aria-valuenow", "35");
    expect(screen.getByText(/^Add a headline/)).toBeInTheDocument();
  });

  it("adds a skill as a chip with Enter, without saving the form, and removes it", async () => {
    renderEditor();
    await userEvent.type(screen.getByLabelText("Skill"), "Wiring");
    await userEvent.type(screen.getByLabelText("Years"), "5{Enter}");
    const chips = screen.getByRole("list", { name: "Your skills" });
    expect(within(chips).getByRole("listitem")).toHaveTextContent("Wiring· 5 yrs");
    expect(saveSeekerProfile).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Skill")).toHaveValue("");
    expect(screen.getByLabelText("Skill")).toHaveFocus();
    expect(screen.getByText("1 of 30 added. Press Enter to add a skill.")).toBeInTheDocument();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();

    // A comma ends the name and moves on to the years, like other tag inputs.
    await userEvent.type(screen.getByLabelText("Skill"), "Plumbing,");
    expect(screen.getByLabelText("Years")).toHaveFocus();
    await userEvent.type(screen.getByLabelText("Years"), "1{Enter}");
    expect(within(chips).getAllByRole("listitem")[1]).toHaveTextContent("Plumbing· 1 yr");

    await userEvent.click(screen.getByRole("button", { name: "Remove Wiring" }));
    expect(within(screen.getByRole("list", { name: "Your skills" })).getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByLabelText("Skill")).toHaveFocus();
  });

  it("refuses an empty or repeated skill and bad years, with the reason under the field", async () => {
    renderEditor({ ...blank, skills: [{ name: "wiring", years: 2 }] });
    await userEvent.click(screen.getByRole("button", { name: "Add skill" }));
    expect(screen.getByLabelText("Skill")).toHaveAccessibleDescription("Enter a skill.");
    expect(screen.getByLabelText("Skill")).toHaveFocus();

    await userEvent.type(screen.getByLabelText("Skill"), "WIRING");
    await userEvent.type(screen.getByLabelText("Years"), "3{Enter}");
    expect(screen.getByLabelText("Skill")).toHaveAccessibleDescription("You already added this skill.");

    await userEvent.clear(screen.getByLabelText("Skill"));
    await userEvent.type(screen.getByLabelText("Skill"), "Tiling");
    await userEvent.clear(screen.getByLabelText("Years"));
    await userEvent.type(screen.getByLabelText("Years"), "99{Enter}");
    expect(screen.getByLabelText("Years")).toHaveAccessibleDescription(/^Enter years from 0 to 60/);
    expect(within(screen.getByRole("list", { name: "Your skills" })).getAllByRole("listitem")).toHaveLength(1);
    expect(saveSeekerProfile).not.toHaveBeenCalled();
  });

  it("Save profile also saves a skill that was typed but not added yet", async () => {
    saveSeekerProfile.mockImplementation(async (input) => ({ ...input, completeness: 30, cv: null }));
    renderEditor();
    await userEvent.type(screen.getByLabelText("Skill"), "Tiling");
    await userEvent.type(screen.getByLabelText("Years"), "2");
    // Typed text alone counts as unsaved, and leaving would warn.
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    const leave = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leave);
    expect(leave.defaultPrevented).toBe(true);

    await userEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(saveSeekerProfile).toHaveBeenCalled());
    expect(saveSeekerProfile.mock.calls[0][0].skills).toEqual([{ name: "Tiling", years: 2 }]);
    expect(await screen.findByText("All changes saved")).toBeInTheDocument();
    expect(screen.getByLabelText("Skill")).toHaveValue("");
  });

  it("a typed skill that cannot be added stops the save and says why", async () => {
    renderEditor();
    await userEvent.type(screen.getByLabelText("Skill"), "Tiling");
    await userEvent.click(screen.getByRole("button", { name: "Save profile" }));
    expect(screen.getByLabelText("Years")).toHaveAccessibleDescription(/^Enter years from 0 to 60/);
    expect(screen.getByLabelText("Years")).toHaveFocus();
    expect(saveSeekerProfile).not.toHaveBeenCalled();
  });

  it("stops taking skills at the limit", () => {
    const skills = Array.from({ length: 30 }, (_, i) => ({ name: `s${i}`, years: 1 }));
    renderEditor({ ...blank, skills });
    expect(screen.queryByLabelText("Skill")).not.toBeInTheDocument();
    expect(screen.getByText("You’ve reached the limit of 30 skills. Remove one to add another.")).toBeInTheDocument();
  });

  it("saves the whole profile as numbers and nulls, then shows the new completeness", async () => {
    saveSeekerProfile.mockImplementation(async (input) => ({ ...input, completeness: 80, cv: null }));
    renderEditor();
    await userEvent.type(screen.getByLabelText("Headline"), "Electrician");
    await userEvent.type(screen.getByLabelText("Expected monthly pay (KES)"), "45000");
    await userEvent.type(screen.getByLabelText("Skill"), "Wiring");
    await userEvent.type(screen.getByLabelText("Years"), "5{Enter}");
    await userEvent.click(screen.getByRole("button", { name: "Save profile" }));

    await waitFor(() => expect(saveSeekerProfile).toHaveBeenCalled());
    const sent = saveSeekerProfile.mock.calls[0][0];
    expect(sent).toEqual({
      headline: "Electrician",
      summary: "",
      location: "",
      expected_salary: 45000,
      availability: "now",
      skills: [{ name: "Wiring", years: 5 }],
      experience: [],
      education: [],
    });
    expect(sent).not.toHaveProperty("completeness");
    expect(sent).not.toHaveProperty("photo");
    expect(await screen.findByRole("meter")).toHaveAttribute("aria-valuenow", "80");
    expect(show).toHaveBeenCalledWith("Profile saved.", "success");
    expect(screen.getByText("All changes saved")).toBeInTheDocument();
  });

  it("shows a server error for a skill next to the skills, not at the top", async () => {
    saveSeekerProfile.mockRejectedValue(
      new ApiError(422, "validation_error", "Please fix the highlighted fields.", {
        "skills.0.name": "That skill is not allowed.",
      }),
    );
    renderEditor({ ...blank, skills: [{ name: "Bad", years: 1 }] });
    await userEvent.type(screen.getByLabelText("Headline"), "x");
    await userEvent.click(screen.getByRole("button", { name: "Save profile" }));

    const skills = screen.getByRole("region", { name: "Skills" });
    expect(await within(skills).findByRole("alert")).toHaveTextContent("Bad: That skill is not allowed.");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("keeps the photo the page already shows when the save answer has none", async () => {
    saveSeekerProfile.mockImplementation(async (input) => ({ ...input, completeness: 20, cv: null }));
    renderEditor({ ...blank, photo: { url: "data:image/jpeg;base64,AAAA", uploaded_at: "2026-12-01T10:00:00Z" } });
    await userEvent.type(screen.getByLabelText("Headline"), "x");
    await userEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(show).toHaveBeenCalledWith("Profile saved.", "success"));
    expect(screen.getByRole("button", { name: "Change your photo" })).toBeInTheDocument();
    expect(screen.getByTestId("avatar-photo")).toHaveAttribute("src", "data:image/jpeg;base64,AAAA");
  });

  it("sends education without date keys when the dates are empty", async () => {
    saveSeekerProfile.mockImplementation(async (input) => ({ ...input, completeness: 10 }));
    renderEditor({ ...blank, education: [{ school: "Poly", qualification: "Diploma" }] });
    await userEvent.type(screen.getByLabelText("Headline"), "x");
    await userEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(saveSeekerProfile).toHaveBeenCalled());
    expect(saveSeekerProfile.mock.calls[0][0].education).toEqual([{ school: "Poly", qualification: "Diploma" }]);
  });

  it("shows a 422 with no field, such as a repeated skill, at the top of the form", async () => {
    saveSeekerProfile.mockRejectedValue(
      new ApiError(422, "validation_error", "Some fields are invalid."),
    );
    renderEditor({ ...blank, skills: [{ name: "Wiring", years: 1 }] });
    await userEvent.type(screen.getByLabelText("Headline"), "x");
    await userEvent.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Some fields are invalid.");
  });

  it("shows the message at the top when a key cannot be mapped", async () => {
    saveSeekerProfile.mockRejectedValue(
      new ApiError(422, "validation_error", "Please fix the highlighted fields.", { cv: "Not here." }),
    );
    renderEditor();
    await userEvent.type(screen.getByLabelText("Headline"), "x");
    await userEvent.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Please fix the highlighted fields.");
  });

  it("limits the number of rows by data, never past 10 schools", () => {
    const education = Array.from({ length: 10 }, () => ({
      school: "S",
      qualification: "",
      start: "2020-01-01",
      end: null,
    }));
    renderEditor({ ...blank, education });
    expect(screen.getByRole("button", { name: "Add education" })).toBeDisabled();
  });
});

describe("the profile card", () => {
  it("shows the name, the headline as it is typed, the town, and the initials without a photo", async () => {
    renderEditor();
    const card = screen.getByRole("region", { name: "Your profile card" });
    expect(card).toHaveTextContent("Wanjiru Kamau");
    expect(card).toHaveTextContent("Add a headline so employers know what you do");
    expect(card).toHaveTextContent("WK");
    await userEvent.type(screen.getByLabelText("Headline"), "Electrician");
    await userEvent.type(screen.getByLabelText("Town or city"), "Nakuru");
    expect(card).toHaveTextContent("Electrician");
    expect(card).toHaveTextContent("Nakuru");
  });

  it("lists what is missing, and each item takes you to its field", async () => {
    renderEditor({ ...blank, headline: "Electrician", cv: { filename: "cv.pdf", size: 1000, uploaded_at: "2026-11-01T00:00:00Z" } });
    const list = screen.getByRole("list", { name: "Still to add" });
    const labels = within(list).getAllByRole("button").map((b) => b.textContent);
    expect(labels).toEqual(["Summary", "Location", "Expected salary", "Skills", "Work history", "Education"]);

    await userEvent.click(within(list).getByRole("button", { name: "Location" }));
    expect(screen.getByLabelText("Town or city")).toHaveFocus();
    await userEvent.click(within(list).getByRole("button", { name: "Skills" }));
    expect(screen.getByLabelText("Skill")).toHaveFocus();
    await userEvent.click(within(list).getByRole("button", { name: "Work history" }));
    expect(screen.getByRole("button", { name: "Add a job" })).toHaveFocus();
  });

  it("says everything is in place at 100", () => {
    renderEditor({ ...blank, completeness: 100, headline: "a", summary: "b", location: "c", expected_salary: 1, skills: [{ name: "x", years: 1 }], experience: [{ company: "c", title: "t", start: "2020-01-01", end: null, description: "" }], education: [{ school: "s", qualification: "q" }], cv: { filename: "cv.pdf", size: 1, uploaded_at: "2026-11-01T00:00:00Z" } });
    expect(screen.getByText("Everything is in place")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Still to add" })).not.toBeInTheDocument();
  });

  it("has a card for each part of the form, and the save bar says whether changes are saved", async () => {
    renderEditor();
    for (const name of ["About you", "Location", "Skills", "Work experience", "Education", "Pay you expect"]) {
      expect(screen.getByRole("region", { name })).toBeInTheDocument();
    }
    expect(screen.getByText("All changes saved")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Summary"), "x");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  });
});

describe("unsaved changes", () => {
  it("warns before leaving the tab only when the form has changes", async () => {
    renderEditor();
    const clean = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);

    await userEvent.type(screen.getByLabelText("Headline"), "x");
    const dirty = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
  });

  it("asks before following an in-app link, and stays if the person says no", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { container } = renderEditor();
    const link = document.createElement("a");
    link.href = "/seeker";
    link.textContent = "Home";
    container.appendChild(link);

    await userEvent.type(screen.getByLabelText("Headline"), "x");
    const clickEvent = new MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(clickEvent);
    expect(confirm).toHaveBeenCalledWith(LEAVE_WARNING);
    expect(clickEvent.defaultPrevented).toBe(true);

    // When the person agrees, the guard must not block the click. jsdom cannot navigate,
    // so a later listener stops it after we have looked at the result.
    confirm.mockReturnValue(true);
    const blockedByGuard: boolean[] = [];
    link.addEventListener("click", (event) => {
      blockedByGuard.push(event.defaultPrevented);
      event.preventDefault();
    });
    link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(blockedByGuard).toEqual([false]);
    confirm.mockRestore();
  });

  it("does not store the profile in browser storage", async () => {
    saveSeekerProfile.mockImplementation(async (input) => ({ ...input, completeness: 20 }));
    window.localStorage.clear();
    window.sessionStorage.clear();
    renderEditor();
    await userEvent.type(screen.getByLabelText("Headline"), "Secret headline");
    await userEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(saveSeekerProfile).toHaveBeenCalled());
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });
});
