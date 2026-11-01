import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/client";
import { CV_TYPES, type Cv, type SeekerProfile } from "@/lib/api/types";
import { UploadAborted, UploadFailed } from "@/lib/api/upload";

const mocks = vi.hoisted(() => ({
  requestCvUpload: vi.fn(),
  confirmCv: vi.fn(),
  cvDownloadUrl: vi.fn(),
  deleteCv: vi.fn(),
  getSeekerProfile: vi.fn(),
  uploadCv: vi.fn(),
  show: vi.fn(),
}));

vi.mock("@/lib/api", async () => {
  const client = await import("@/lib/api/client");
  const { show: _show, uploadCv, ...api } = mocks;
  void _show;
  return { ApiError: client.ApiError, api, uploadCv };
});
vi.mock("@/components/ui/Toast", () => ({ useToast: () => ({ show: mocks.show }) }));

import { CvCard } from "./CvCard";

const ticket = {
  upload_url: "https://storage.example/put-here",
  method: "PUT" as const,
  headers: { "Content-Type": CV_TYPES.pdf },
  expires_in: 600,
};

const existing: Cv = { filename: "Old CV.pdf", size: 245 * 1024, uploaded_at: "2026-10-30T08:00:00Z" };

const withCv = (cv: Cv | null): SeekerProfile => ({
  headline: "",
  summary: "",
  location: "",
  expected_salary: null,
  availability: "now",
  skills: [],
  experience: [],
  education: [],
  completeness: cv ? 10 : 0,
  cv,
});

const pdfFile = (name = "My CV.pdf", size = 2000) =>
  new File([new Uint8Array(size)], name, { type: CV_TYPES.pdf });

function setup(cv: Cv | null = null) {
  const onChange = vi.fn();
  const view = render(<CvCard cv={cv} onChange={onChange} />);
  const input = () => view.container.querySelector("input[type=file]") as HTMLInputElement;
  return { onChange, input };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("CvCard: first upload", () => {
  it("asks for a link, sends the file, confirms, and hands back the new profile", async () => {
    const saved = withCv({ filename: "My CV.pdf", size: 2000, uploaded_at: "2026-11-01T10:00:00Z" });
    mocks.requestCvUpload.mockResolvedValue(ticket);
    mocks.uploadCv.mockImplementation(async (_t, _f, onProgress) => onProgress(1));
    mocks.confirmCv.mockResolvedValue(saved);

    const { input, onChange } = setup();
    expect(screen.getByRole("button", { name: "Choose a file" })).toBeInTheDocument();
    await userEvent.upload(input(), pdfFile());

    await waitFor(() => expect(onChange).toHaveBeenCalledWith(saved));
    expect(mocks.requestCvUpload).toHaveBeenCalledWith({
      filename: "My CV.pdf",
      content_type: CV_TYPES.pdf,
      size: 2000,
    });
    expect(mocks.uploadCv).toHaveBeenCalledTimes(1);
    expect(mocks.uploadCv.mock.calls[0][0]).toBe(ticket);
    expect(mocks.confirmCv).toHaveBeenCalledTimes(1);
    expect(mocks.show).toHaveBeenCalledWith("Your CV is saved.", "success");
  });

  it("shows progress while the file is going", async () => {
    mocks.requestCvUpload.mockResolvedValue(ticket);
    let finish: () => void = () => {};
    mocks.uploadCv.mockImplementation(
      (_t, _f, onProgress) =>
        new Promise<void>((resolve) => {
          onProgress(0.4);
          finish = resolve;
        }),
    );
    mocks.confirmCv.mockResolvedValue(withCv(existing));

    const { input } = setup();
    await userEvent.upload(input(), pdfFile());
    const bar = await screen.findByRole("progressbar", { name: "CV upload" });
    await waitFor(() => expect(bar).toHaveAttribute("aria-valuenow", "40"));
    expect(screen.getByText("40%")).toBeInTheDocument();
    finish();
    await waitFor(() => expect(screen.queryByRole("progressbar")).not.toBeInTheDocument());
  });

  it("refuses a wrong file type on the spot, without calling the API", async () => {
    const { input } = setup();
    await userEvent.upload(
      input(),
      new File(["x"], "photo.png", { type: "image/png" }),
      { applyAccept: false },
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Only PDF and Word (.docx) files are allowed.");
    expect(mocks.requestCvUpload).not.toHaveBeenCalled();
  });

  it("refuses a file over 5 MB on the spot", async () => {
    const { input } = setup();
    await userEvent.upload(input(), pdfFile("big.pdf", 5 * 1024 * 1024 + 1));
    expect(await screen.findByRole("alert")).toHaveTextContent("The file must be 5 MB or smaller.");
    expect(mocks.requestCvUpload).not.toHaveBeenCalled();
  });

  it("shows the server's message for a 422 and does not offer a retry of the same file", async () => {
    mocks.requestCvUpload.mockRejectedValue(
      new ApiError(422, "validation_error", "Please fix.", { size: "The file must be 5 MB or smaller." }),
    );
    const { input } = setup();
    await userEvent.upload(input(), pdfFile());
    expect(await screen.findByRole("alert")).toHaveTextContent("The file must be 5 MB or smaller.");
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("says so on 429", async () => {
    mocks.requestCvUpload.mockRejectedValue(new ApiError(429, "rate_limited", "Slow down."));
    const { input } = setup();
    await userEvent.upload(input(), pdfFile());
    expect(await screen.findByRole("alert")).toHaveTextContent("You’ve tried too many times");
  });

  it("offers Try again after a dropped connection, and starts over with a fresh link", async () => {
    mocks.requestCvUpload.mockResolvedValue(ticket);
    mocks.uploadCv.mockRejectedValueOnce(new UploadFailed("The upload didn’t finish. Check your connection and try again."));
    mocks.uploadCv.mockImplementationOnce(async (_t, _f, onProgress) => onProgress(1));
    mocks.confirmCv.mockResolvedValue(withCv(existing));

    const { input, onChange } = setup();
    await userEvent.upload(input(), pdfFile());
    expect(await screen.findByRole("alert")).toHaveTextContent("The upload didn’t finish");
    expect(mocks.confirmCv).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(mocks.requestCvUpload).toHaveBeenCalledTimes(2);
  });

  it("stops on Cancel, never confirms, and shows no error", async () => {
    mocks.requestCvUpload.mockResolvedValue(ticket);
    mocks.uploadCv.mockImplementation(
      (_t, _f, _p, signal: AbortSignal) =>
        new Promise<void>((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new UploadAborted()));
        }),
    );
    const { input } = setup();
    await userEvent.upload(input(), pdfFile());
    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("progressbar")).not.toBeInTheDocument());
    expect(mocks.confirmCv).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose a file" })).toBeInTheDocument();
  });

  it("keeps a very long file name from breaking the layout", async () => {
    const longName = `${"a".repeat(180)}.pdf`;
    const cv = { ...existing, filename: longName };
    setup(cv);
    const name = screen.getByText(longName);
    expect(name).toHaveClass("truncate");
    expect(name).toHaveAttribute("title", longName);
  });
});

describe("CvCard: a CV is already there", () => {
  it("shows its name, kind, size and date, with Replace, Download and Remove", () => {
    setup(existing);
    expect(screen.getByText("Old CV.pdf")).toBeInTheDocument();
    expect(screen.getByText("PDF · 245 KB · Added 30 Oct 2026")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Replace CV" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove" })).toBeInTheDocument();
  });

  it("opens the short-lived download link in a new tab", async () => {
    mocks.cvDownloadUrl.mockResolvedValue({ download_url: "https://storage.example/get", expires_in: 300 });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    setup(existing);
    await userEvent.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    click.mockRestore();
  });

  it("asks before removing, then removes, reloads the profile and says so", async () => {
    mocks.deleteCv.mockResolvedValue(undefined);
    const fresh = withCv(null);
    mocks.getSeekerProfile.mockResolvedValue(fresh);
    const { onChange } = setup(existing);

    await userEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByText(/Remove this CV\?/)).toBeInTheDocument();
    expect(mocks.deleteCv).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Yes, remove it" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(fresh));
    expect(mocks.show).toHaveBeenCalledWith("Your CV was removed.", "success");
  });

  it("changes nothing when you choose Keep it", async () => {
    setup(existing);
    await userEvent.click(screen.getByRole("button", { name: "Remove" }));
    await userEvent.click(screen.getByRole("button", { name: "Keep it" }));
    expect(mocks.deleteCv).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Replace CV" })).toBeInTheDocument();
  });
});
