import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/client";
import type { CompanyProfile } from "@/lib/api/types";

const { query, save, show } = vi.hoisted(() => ({
  query: { current: {} as Record<string, unknown> },
  save: vi.fn(),
  show: vi.fn(),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("./useCompany", () => ({ useCompany: () => query.current, COMPANY_QUERY_KEY: ["employer-company"] }));
vi.mock("@/lib/api", async () => {
  const client = await import("@/lib/api/client");
  const types = await import("@/lib/api/types");
  return { ...types, ApiError: client.ApiError, api: { saveCompanyProfile: save } };
});
vi.mock("@/components/ui/Toast", () => ({ useToast: () => ({ show }) }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ setQueryData: vi.fn() }) }));

import { CompanyPage } from "./CompanyPage";

const empty: CompanyProfile = { company_name: "", industry: "", size: "", location: "", website: "", description: "" };
const demo: CompanyProfile = { ...empty, company_name: "Otieno Traders" };

function showPage(data: CompanyProfile = demo) {
  query.current = { isPending: false, isError: false, data, refetch: vi.fn() };
  return render(<CompanyPage />);
}

afterEach(() => {
  save.mockReset();
  show.mockReset();
});

describe("CompanyPage states", () => {
  it("shows a skeleton while loading", () => {
    query.current = { isPending: true, isError: false };
    render(<CompanyPage />);
    expect(screen.getByRole("status", { name: "Loading your company profile" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
  });

  it("shows a plain message and a retry on an error", async () => {
    const refetch = vi.fn();
    query.current = { isPending: false, isError: true, refetch };
    render(<CompanyPage />);
    expect(screen.getByRole("alert")).toHaveTextContent("Check your connection, then try again.");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: "Back to home" })).toHaveAttribute("href", "/employer");
  });
});

describe("CompanyEditor", () => {
  it("loads the saved values and shows progress as 1 of 6 for the demo employer", () => {
    showPage();
    expect(screen.getByRole("heading", { level: 1, name: "Company profile" })).toBeInTheDocument();
    expect(screen.getByLabelText("Company name")).toHaveValue("Otieno Traders");
    expect(screen.getByRole("meter", { name: "Company profile completeness" })).toHaveAttribute("aria-valuenow", "17");
    expect(screen.getByText("1 of 6 filled in")).toBeInTheDocument();
    expect(screen.getByText(/Still to add: industry, company size, location, website and about the company\./)).toBeInTheDocument();
    expect(screen.getByText("All changes saved.")).toBeInTheDocument();
  });

  it("saves the trimmed values with a toast and updates the progress", async () => {
    save.mockImplementation(async (value: CompanyProfile) => value);
    showPage();
    await userEvent.type(screen.getByLabelText("Industry"), "  Retail  ");
    expect(screen.getByText("You have unsaved changes.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save company profile" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledWith({ ...demo, industry: "Retail" });
    expect(show).toHaveBeenCalledWith("Company profile saved.", "success");
    expect(await screen.findByText("2 of 6 filled in")).toBeInTheDocument();
    expect(screen.getByText("All changes saved.")).toBeInTheDocument();
  });

  it("shows contract limits under the fields without calling the API", async () => {
    showPage();
    await userEvent.type(screen.getByLabelText("Website"), "not a link");
    await userEvent.click(screen.getByRole("button", { name: "Save company profile" }));
    expect(await screen.findByText("Enter a valid web address starting with http:// or https://.")).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
  });

  it("puts the API's field errors under the matching fields", async () => {
    save.mockRejectedValue(
      new ApiError(422, "validation_error", "Some fields are invalid.", { company_name: "Use 200 characters or fewer." }),
    );
    showPage();
    await userEvent.click(screen.getByRole("button", { name: "Save company profile" }));
    const field = screen.getByLabelText("Company name");
    await waitFor(() => expect(field).toHaveAccessibleDescription("Use 200 characters or fewer."));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(show).not.toHaveBeenCalled();
  });

  it("shows an unknown API error at the top of the form", async () => {
    save.mockRejectedValue(new ApiError(500, "network_error", "We couldn’t reach Apptitude.", {}));
    showPage();
    await userEvent.click(screen.getByRole("button", { name: "Save company profile" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t reach Apptitude.");
  });

  it("takes a very long name, an emoji description and non-Latin text without trouble", async () => {
    save.mockImplementation(async (value: CompanyProfile) => value);
    showPage(empty);
    const name = screen.getByLabelText("Company name");
    await userEvent.click(name);
    await userEvent.paste("李小龍 🚚 " + "W".repeat(150));
    const about = screen.getByLabelText("About the company", { selector: "textarea" });
    await userEvent.click(about);
    await userEvent.paste("😀".repeat(500));
    expect(within(document.body).getByText(/characters \(1,000 used\)/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save company profile" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  });
});
