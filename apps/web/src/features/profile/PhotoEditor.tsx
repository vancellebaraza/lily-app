"use client";

import { useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/shell/Avatar";
import { CameraIcon } from "@/components/ui/icons";
import { useToast } from "@/components/ui/Toast";
import { api, ApiError, uploadFile } from "@/lib/api";
import { UploadAborted, UploadFailed } from "@/lib/api/upload";
import type { ProfilePhoto } from "@/lib/api/types";
import {
  checkPhotoFile,
  clampCrop,
  coverScale,
  cropToBlob,
  loadImage,
  PHOTO_ACCEPT,
  PHOTO_UNAVAILABLE,
  ZOOM_MAX,
  ZOOM_MIN,
  type Crop,
  type LoadedImage,
} from "./photo";

/** The round frame, in CSS pixels. The crop maths uses the same number. */
export const FRAME = 208;
const STEP = 10; // arrow keys move the photo this many pixels
const TOO_MANY = "You’ve tried too many times. Please wait a while and try again.";
const GENERIC = "Something went wrong. Please try again.";

const pill =
  "press inline-flex min-h-touch items-center justify-center rounded-pill px-5 font-semibold transition-colors duration-(--motion-duration) ease-press disabled:cursor-not-allowed disabled:opacity-60";
const dark = `${pill} bg-hero text-on-hero hover:bg-hero-raised`;
const quiet = `${pill} text-ink hover:bg-hairline/70`;

function messageFor(error: unknown): string {
  if (error instanceof UploadFailed) return error.message;
  if (error instanceof ApiError) {
    // The live backend has no photo calls yet: say so plainly instead of "not found".
    if (error.status === 404 || error.status === 405) return PHOTO_UNAVAILABLE;
    if (error.code === "rate_limited") return TOO_MANY;
    const { file, content_type, size } = error.fields;
    return file ?? content_type ?? size ?? error.message;
  }
  if (error instanceof Error && error.message) return error.message;
  return GENERIC;
}

type Editing = { loaded: LoadedImage; crop: Crop };

/**
 * The photo in the profile card. Choose or drop an image, place it in the round frame (drag, arrow
 * keys, zoom), then Save photo. Like the CV, the photo saves on its own and does not wait for
 * "Save profile". `onChange` hands back the new photo (or null) so the card and the avatars update.
 */
export function PhotoEditor({
  name,
  photo,
  onChange,
  onPlacing,
}: {
  name: string;
  photo: ProfilePhoto | null;
  onChange: (photo: ProfilePhoto | null) => void;
  /** Told when a chosen photo is being placed and not saved yet, so leaving the page can warn. */
  onPlacing?: (placing: boolean) => void;
}) {
  const toast = useToast();
  const picker = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const abort = useRef<AbortController | null>(null);
  const drag = useRef<{ pointer: number; x: number; y: number; start: Crop } | null>(null);

  // The preview is an object URL: give it back when it is no longer shown, and stop a send on leave.
  const previewUrl = editing?.loaded.url;
  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);
  useEffect(() => () => abort.current?.abort(), []);
  const placing = editing !== null;
  useEffect(() => {
    onPlacing?.(placing);
  }, [placing, onPlacing]);

  function focusLater(id: string) {
    window.setTimeout(() => document.getElementById(id)?.focus(), 0);
  }

  async function open(file: File) {
    setAsking(false);
    const check = checkPhotoFile(file);
    if (!check.ok) {
      setError(check.message);
      return;
    }
    setError(null);
    try {
      const loaded = await loadImage(file);
      setEditing({ loaded, crop: { zoom: 1, x: 0, y: 0 } });
      setAnnouncement("Your photo is ready to place. Drag it, or use the arrow keys, then save.");
      focusLater("photo-frame");
    } catch (failure) {
      setError(messageFor(failure));
    }
  }

  function onPick(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ""; // so choosing the same file again still counts
    if (file) void open(file);
  }

  function onDrop(event: React.DragEvent) {
    event.preventDefault();
    setDragging(false);
    if (saving) return;
    const file = event.dataTransfer.files?.[0];
    if (file) void open(file);
  }

  function place(next: Crop) {
    setEditing((current) => (current ? { ...current, crop: clampCrop(next, current.loaded.width, current.loaded.height, FRAME) } : current));
  }

  function cancel() {
    abort.current?.abort();
    setEditing(null);
    setError(null);
    focusLater("photo-choose");
  }

  async function save() {
    if (!editing) return;
    setSaving(true);
    setError(null);
    const controller = new AbortController();
    abort.current = controller;
    setAnnouncement("Saving your photo.");
    try {
      // Ask for the link only after cropping: storage checks the exact size of what arrives.
      const blob = await cropToBlob(editing.loaded, editing.crop, FRAME);
      const ticket = await api.requestPhotoUpload({ content_type: blob.type || "image/jpeg", size: blob.size });
      await uploadFile(ticket, blob, () => {}, controller.signal);
      const profile = await api.confirmPhoto();
      onChange(profile.photo ?? null);
      setEditing(null);
      setAnnouncement("Your photo is saved.");
      toast.show("Your photo is saved.", "success");
      focusLater("photo-choose");
    } catch (failure) {
      if (!(failure instanceof UploadAborted)) {
        const message = messageFor(failure);
        setError(message);
        setAnnouncement(message);
      }
    } finally {
      abort.current = null;
      setSaving(false);
    }
  }

  async function remove() {
    setRemoving(true);
    setError(null);
    try {
      await api.deletePhoto();
      onChange(null);
      setAsking(false);
      toast.show("Your photo was removed.", "success");
      focusLater("photo-choose");
    } catch (failure) {
      setError(messageFor(failure));
    } finally {
      setRemoving(false);
    }
  }

  /* Dragging: the frame keeps the pointer even if it leaves, and a second finger is ignored. No
     animation while moving: the photo follows the finger exactly. */
  function onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (!editing || drag.current || saving) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, start: editing.crop };
  }
  function onPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.pointer !== event.pointerId) return;
    place({ ...d.start, x: d.start.x + event.clientX - d.x, y: d.start.y + event.clientY - d.y });
  }
  function onPointerUp(event: React.PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointer === event.pointerId) drag.current = null;
  }
  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (!editing) return;
    const { crop } = editing;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      place({ ...crop, x: crop.x + move[0], y: crop.y + move[1] });
    } else if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      place({ ...crop, zoom: crop.zoom + 0.1 });
    } else if (event.key === "-") {
      event.preventDefault();
      place({ ...crop, zoom: crop.zoom - 0.1 });
    }
  }

  const status = (
    <p role="status" className="sr-only">
      {announcement}
    </p>
  );
  const errorBox = error ? (
    <p role="alert" className="rise-in w-full rounded-control bg-danger-tint px-4 py-3 text-left text-small text-danger">
      {error}
    </p>
  ) : null;
  const input = (
    <input ref={picker} type="file" accept={PHOTO_ACCEPT} onChange={onPick} className="sr-only" tabIndex={-1} aria-label="Choose a profile photo" />
  );

  if (editing) {
    const { loaded, crop } = editing;
    const base = coverScale(loaded.width, loaded.height, FRAME);
    return (
      <div role="group" aria-label="Place your photo" className="flex w-full flex-col items-center gap-4">
        <div
          id="photo-frame"
          tabIndex={0}
          role="img"
          aria-label="Photo preview. Drag to move it, or use the arrow keys. Plus and minus zoom."
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onKeyDown={onKeyDown}
          style={{ width: FRAME, height: FRAME }}
          className="relative shrink-0 cursor-grab touch-none overflow-hidden rounded-full bg-hairline shadow-card-soft ring-4 ring-surface outline-offset-4 select-none active:cursor-grabbing"
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL, which next/image cannot load */}
          <img
            src={loaded.url}
            alt=""
            draggable={false}
            data-testid="photo-preview"
            style={{
              width: loaded.width * base,
              height: loaded.height * base,
              maxWidth: "none",
              transform: `translate(-50%, -50%) translate(${crop.x}px, ${crop.y}px) scale(${crop.zoom})`,
            }}
            className="pointer-events-none absolute top-1/2 left-1/2"
          />
        </div>
        <label className="flex w-full max-w-[16rem] items-center gap-3 text-small font-medium text-ink-soft">
          <span>Zoom</span>
          <input
            type="range"
            min={ZOOM_MIN}
            max={ZOOM_MAX}
            step={0.01}
            value={crop.zoom}
            onChange={(event) => place({ ...crop, zoom: Number(event.target.value) })}
            className="h-touch min-w-0 flex-1 accent-(--color-accent)"
          />
        </label>
        <p className="text-small text-ink-soft">Drag the photo to place your face in the circle.</p>
        <div className="flex flex-wrap justify-center gap-2">
          <button type="button" className={dark} disabled={saving} aria-busy={saving || undefined} onClick={() => void save()}>
            {saving ? "Saving…" : "Save photo"}
          </button>
          <button type="button" className={quiet} onClick={cancel}>
            Cancel
          </button>
        </div>
        {errorBox}
        {status}
        {input}
      </div>
    );
  }

  return (
    <div
      className="flex w-full flex-col items-center gap-3"
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <div className="relative">
        <Avatar
          name={name}
          src={photo?.url}
          className={`size-32 text-[2.25rem] ring-4 transition-[box-shadow] duration-(--motion-duration) ease-press ${dragging ? "ring-accent" : "ring-surface"}`}
        />
        <button
          id="photo-choose"
          type="button"
          onClick={() => picker.current?.click()}
          aria-label={photo ? "Change your photo" : "Add a photo"}
          className="press absolute right-0 bottom-0 flex size-11 items-center justify-center rounded-full bg-hero text-on-hero shadow-card-soft ring-4 ring-card-warm transition-colors duration-(--motion-duration) ease-press hover:bg-hero-raised"
        >
          <CameraIcon width={20} height={20} strokeWidth={2} />
        </button>
      </div>

      {asking ? (
        <div role="group" aria-label="Remove your photo" className="rise-in flex flex-col items-center gap-2">
          <p className="text-small">Remove your photo? Your initials will show instead.</p>
          <div className="flex gap-2">
            <button id="photo-confirm-remove" type="button" className={dark} disabled={removing} aria-busy={removing || undefined} onClick={() => void remove()}>
              Yes, remove
            </button>
            <button
              type="button"
              className={quiet}
              disabled={removing}
              onClick={() => {
                setAsking(false);
                focusLater("photo-remove");
              }}
            >
              Keep it
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-center gap-x-1 text-small">
          <button type="button" className="press min-h-touch rounded-pill px-3 font-semibold text-accent-strong hover:bg-accent-tint" onClick={() => picker.current?.click()}>
            {photo ? "Change photo" : "Upload a photo"}
          </button>
          {photo ? (
            <button
              id="photo-remove"
              type="button"
              className="press min-h-touch rounded-pill px-3 font-semibold text-ink-soft hover:bg-hairline/70"
              onClick={() => {
                setAsking(true);
                setError(null);
                focusLater("photo-confirm-remove");
              }}
            >
              Remove
            </button>
          ) : null}
        </div>
      )}
      <p className="-mt-2 text-center text-[0.8125rem] text-ink-soft">JPG, PNG or WebP, up to 5 MB</p>
      {errorBox}
      {status}
      {input}
    </div>
  );
}
