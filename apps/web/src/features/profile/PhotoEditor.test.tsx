import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/client";
import type { ProfilePhoto } from "@/lib/api/types";

const { requestPhotoUpload, confirmPhoto, deletePhoto, uploadFile, show, loadImage, cropToBlob } = vi.hoisted(() => ({
  requestPhotoUpload: vi.fn(),
  confirmPhoto: vi.fn(),
  deletePhoto: vi.fn(),
  uploadFile: vi.fn(),
  show: vi.fn(),
  loadImage: vi.fn(),
  cropToBlob: vi.fn(),
}));

vi.mock("@/lib/api", async () => {
  const client = await import("@/lib/api/client");
  return { ApiError: client.ApiError, api: { requestPhotoUpload, confirmPhoto, deletePhoto }, uploadFile };
});
vi.mock("@/components/ui/Toast", () => ({ useToast: () => ({ show }) }));
// jsdom cannot decode images or draw on a canvas, so those two steps are stood in for.
vi.mock("./photo", async (original) => ({ ...(await original<typeof import("./photo")>()), loadImage, cropToBlob }));

import { PhotoEditor } from "./PhotoEditor";
import { PHOTO_TOO_SMALL, PHOTO_UNAVAILABLE, PHOTO_WRONG_TYPE } from "./photo";

const saved: ProfilePhoto = { url: "data:image/jpeg;base64,BBBB", uploaded_at: "2026-12-02T09:00:00Z" };
const ticket = { upload_url: "mock-upload://photo/1", method: "PUT", headers: { "Content-Type": "image/jpeg" }, expires_in: 600 };
const cropped = new Blob([new Uint8Array(4321)], { type: "image/jpeg" });
const jpg = () => new File([new Uint8Array(2000)], "me.jpg", { type: "image/jpeg" });

function setup(photo: ProfilePhoto | null = null) {
  const onChange = vi.fn();
  render(<PhotoEditor name="Wanjiru Kamau" photo={photo} onChange={onChange} />);
  return { onChange, picker: screen.getByLabelText("Choose a profile photo") };
}

beforeEach(() => {
  vi.clearAllMocks();
  loadImage.mockResolvedValue({ image: {}, url: "blob:preview", width: 1000, height: 500 });
  cropToBlob.mockResolvedValue(cropped);
  requestPhotoUpload.mockResolvedValue(ticket);
  uploadFile.mockResolvedValue(undefined);
  confirmPhoto.mockResolvedValue({ photo: saved });
  deletePhoto.mockResolvedValue(undefined);
  URL.revokeObjectURL = vi.fn();
});

describe("PhotoEditor: choosing", () => {
  it("shows initials and an Add a photo button when there is no photo", () => {
    setup();
    expect(screen.getByRole("button", { name: "Add a photo" })).toBeInTheDocument();
    expect(screen.getByText("WK")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
  });

  it("refuses a wrong type on the spot, without reading it or calling the API", async () => {
    const { picker } = setup();
    await userEvent.upload(picker, new File(["x"], "cv.pdf", { type: "application/pdf" }), { applyAccept: false });
    expect(screen.getByRole("alert")).toHaveTextContent(PHOTO_WRONG_TYPE);
    expect(loadImage).not.toHaveBeenCalled();
    expect(requestPhotoUpload).not.toHaveBeenCalled();
  });

  it("says so when the image is too small or cannot be read", async () => {
    loadImage.mockRejectedValueOnce(new Error(PHOTO_TOO_SMALL));
    const { picker } = setup();
    await userEvent.upload(picker, jpg());
    expect(await screen.findByRole("alert")).toHaveTextContent(PHOTO_TOO_SMALL);
    expect(screen.queryByRole("group", { name: "Place your photo" })).not.toBeInTheDocument();
  });

  it("shows a round preview to place: drag, arrow keys and zoom move it, within the edges", async () => {
    const { picker } = setup();
    await userEvent.upload(picker, jpg());
    const group = await screen.findByRole("group", { name: "Place your photo" });
    const frame = within(group).getByRole("img", { name: /Photo preview/ });
    const preview = within(group).getByTestId("photo-preview");
    expect(preview).toHaveAttribute("src", "blob:preview");
    await waitFor(() => expect(frame).toHaveFocus());
    expect(preview.style.transform).toBe("translate(-50%, -50%) translate(0px, 0px) scale(1)");

    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    expect(preview.style.transform).toContain("translate(20px, 0px)");
    // Up does nothing at zoom 1: the image is exactly as tall as the frame.
    await userEvent.keyboard("{ArrowUp}");
    expect(preview.style.transform).toContain("translate(20px, 0px)");

    fireEvent.change(within(group).getByRole("slider", { name: "Zoom" }), { target: { value: "2" } });
    expect(preview.style.transform).toContain("scale(2)");

    fireEvent.pointerDown(frame, { pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(frame, { pointerId: 1, clientX: 70, clientY: 130 });
    // A second finger is ignored.
    fireEvent.pointerMove(frame, { pointerId: 2, clientX: 0, clientY: 0 });
    fireEvent.pointerUp(frame, { pointerId: 1 });
    expect(preview.style.transform).toContain("translate(-10px, 30px)");
  });

  it("takes a dropped image too", async () => {
    setup();
    const target = screen.getByRole("button", { name: "Add a photo" }).parentElement!.parentElement!;
    await act(async () => {
      fireEvent.drop(target, { dataTransfer: { files: [jpg()] } });
    });
    expect(await screen.findByRole("group", { name: "Place your photo" })).toBeInTheDocument();
  });

  it("tells the page while a photo is being placed, so leaving can warn", async () => {
    const onPlacing = vi.fn();
    render(<PhotoEditor name="Wanjiru Kamau" photo={null} onChange={vi.fn()} onPlacing={onPlacing} />);
    expect(onPlacing).toHaveBeenLastCalledWith(false);
    await userEvent.upload(screen.getByLabelText("Choose a profile photo"), jpg());
    await waitFor(() => expect(onPlacing).toHaveBeenLastCalledWith(true));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onPlacing).toHaveBeenLastCalledWith(false);
  });

  it("Cancel goes back without sending anything", async () => {
    const { picker } = setup();
    await userEvent.upload(picker, jpg());
    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Add a photo" })).toBeInTheDocument();
    expect(requestPhotoUpload).not.toHaveBeenCalled();
  });
});

describe("PhotoEditor: saving", () => {
  it("crops, asks for a link with the cropped size, sends it straight to storage, then confirms", async () => {
    const { picker, onChange } = setup();
    await userEvent.upload(picker, jpg());
    await userEvent.click(await screen.findByRole("button", { name: "Save photo" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(saved));
    expect(cropToBlob).toHaveBeenCalledWith(expect.objectContaining({ width: 1000, height: 500 }), { zoom: 1, x: 0, y: 0 }, 208);
    expect(requestPhotoUpload).toHaveBeenCalledWith({ content_type: "image/jpeg", size: 4321 });
    expect(uploadFile).toHaveBeenCalledWith(ticket, cropped, expect.any(Function), expect.any(AbortSignal));
    expect(confirmPhoto).toHaveBeenCalled();
    expect(show).toHaveBeenCalledWith("Your photo is saved.", "success");
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:preview");
  });

  it("says photos are not available yet when the backend has no photo calls (404)", async () => {
    requestPhotoUpload.mockRejectedValue(new ApiError(404, "not_found", "Not found."));
    const { picker, onChange } = setup();
    await userEvent.upload(picker, jpg());
    await userEvent.click(await screen.findByRole("button", { name: "Save photo" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(PHOTO_UNAVAILABLE);
    expect(onChange).not.toHaveBeenCalled();
    // The preview stays, so the person can try again.
    expect(screen.getByRole("button", { name: "Save photo" })).toBeEnabled();
  });

  it("shows the server's reason for a refused image", async () => {
    requestPhotoUpload.mockRejectedValue(new ApiError(422, "validation_error", "Please fix the highlighted fields.", { size: "The image must be 5 MB or smaller." }));
    const { picker } = setup();
    await userEvent.upload(picker, jpg());
    await userEvent.click(await screen.findByRole("button", { name: "Save photo" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The image must be 5 MB or smaller.");
  });
});

describe("PhotoEditor: a photo is there", () => {
  it("shows it, with Change and Remove", () => {
    setup(saved);
    expect(screen.getByTestId("avatar-photo")).toHaveAttribute("src", saved.url);
    expect(screen.getByRole("button", { name: "Change your photo" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change photo" })).toBeInTheDocument();
  });

  it("asks before removing; Keep it changes nothing; Yes, remove removes it", async () => {
    const { onChange } = setup(saved);
    await userEvent.click(screen.getByRole("button", { name: "Remove" }));
    const ask = screen.getByRole("group", { name: "Remove your photo" });
    expect(ask).toHaveTextContent("Remove your photo? Your initials will show instead.");
    await userEvent.click(within(ask).getByRole("button", { name: "Keep it" }));
    expect(deletePhoto).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Remove" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, remove" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(null));
    expect(deletePhoto).toHaveBeenCalled();
    expect(show).toHaveBeenCalledWith("Your photo was removed.", "success");
  });
});
