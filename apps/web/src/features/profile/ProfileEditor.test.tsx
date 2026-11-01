import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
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

function renderEditor(profile: SeekerProfile = blank) {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <ProfileEditor profile={profile} />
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

  it("adds and removes skill rows, and stops at the limit", async () => {
    renderEditor();
    const add = screen.getByRole("button", { name: "Add a skill" });
    await userEvent.click(add);
    await userEvent.click(add);
    expect(screen.getAllByLabelText("Skill")).toHaveLength(2);
    expect(screen.getByText("2 of 30 added.")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Remove skill 1" }));
    expect(screen.getAllByLabelText("Skill")).toHaveLength(1);
  });

  it("disables the add button at the limit", () => {
    const skills = Array.from({ length: 30 }, (_, i) => ({ name: `s${i}`, years: 1 }));
    renderEditor({ ...blank, skills });
    expect(screen.getByRole("button", { name: "Add a skill" })).toBeDisabled();
    expect(screen.getByText("You’ve reached the limit of 30.")).toBeInTheDocument();
  });

  it("shows a message under a row field and does not send when a row is incomplete", async () => {
    renderEditor();
    await userEvent.click(screen.getByRole("button", { name: "Add a skill" }));
    await userEvent.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByText("Enter a skill.")).toBeInTheDocument();
    expect(screen.getByText(/^Enter years from 0 to 60/)).toBeInTheDocument();
    expect(saveSeekerProfile).not.toHaveBeenCalled();
  });

  it("saves the whole profile as numbers and nulls, then shows the new completeness", async () => {
    saveSeekerProfile.mockImplementation(async (input) => ({ ...input, completeness: 80 }));
    renderEditor();
    await userEvent.type(screen.getByLabelText("Headline"), "Electrician");
    await userEvent.type(screen.getByLabelText("Expected monthly pay (KES)"), "45000");
    await userEvent.click(screen.getByRole("button", { name: "Add a skill" }));
    await userEvent.type(screen.getByLabelText("Skill"), "Wiring");
    await userEvent.type(screen.getByLabelText("Years"), "5");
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
    expect(await screen.findByRole("meter")).toHaveAttribute("aria-valuenow", "80");
    expect(show).toHaveBeenCalledWith("Profile saved.", "success");
    expect(screen.getByText("All changes saved.")).toBeInTheDocument();
  });

  it("puts API errors for rows under the right field", async () => {
    saveSeekerProfile.mockRejectedValue(
      new ApiError(422, "validation_error", "Please fix the highlighted fields.", {
        "skills.0.name": "That skill is not allowed.",
      }),
    );
    renderEditor({ ...blank, skills: [{ name: "Bad", years: 1 }] });
    await userEvent.type(screen.getByLabelText("Headline"), "x");
    await userEvent.click(screen.getByRole("button", { name: "Save profile" }));

    await waitFor(() =>
      expect(screen.getByLabelText("Skill")).toHaveAccessibleDescription("That skill is not allowed."),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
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
