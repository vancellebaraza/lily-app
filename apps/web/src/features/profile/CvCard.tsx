"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { GlossTile } from "@/components/ui/GlossTile";
import { FileIcon } from "@/components/ui/icons";
import { useToast } from "@/components/ui/Toast";
import { api, ApiError, uploadCv } from "@/lib/api";
import { UploadAborted, UploadFailed } from "@/lib/api/upload";
import type { Cv, SeekerProfile } from "@/lib/api/types";
import { checkCvFile, formatAdded, formatSize, kindOf } from "./cv";

const TOO_MANY = "You’ve tried too many times. Please wait a while and try again.";
const GENERIC = "Something went wrong. Please try again.";
const PICK_ACCEPT =
  ".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

type Step = "preparing" | "uploading" | "finishing";
type Upload = { name: string; step: Step; progress: number };

/** The most useful message from a failed call: the field the server named, else its own message. */
function messageFor(error: unknown): string {
  if (error instanceof UploadFailed) return error.message;
  if (error instanceof ApiError) {
    if (error.code === "rate_limited") return TOO_MANY;
    const { file, content_type, size, filename } = error.fields;
    return file ?? content_type ?? size ?? filename ?? error.message;
  }
  return GENERIC;
}

function focusLater(id: string) {
  window.setTimeout(() => document.getElementById(id)?.focus(), 0);
}

/** Opens a short-lived download link in a new tab. */
function openLink(url: string) {
  const link = document.createElement("a");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.click();
}

/**
 * Upload, replace, download and remove the CV. These actions save at once and do not wait for
 * "Save profile". `onChange` hands the fresh profile back so the meter can move.
 */
export function CvCard({
  cv,
  onChange,
}: {
  cv: Cv | null;
  onChange: (profile: SeekerProfile) => void;
}) {
  const toast = useToast();
  const [upload, setUpload] = useState<Upload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retryFile, setRetryFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState<"download" | "remove" | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);

  // Leaving the page stops a send that is still going.
  useEffect(() => () => controller.current?.abort(), []);

  async function start(file: File) {
    const check = checkCvFile(file);
    if (!check.ok) {
      setError(check.message);
      setRetryFile(null);
      return;
    }
    setError(null);
    setRetryFile(null);
    setAsking(false);
    const abort = new AbortController();
    controller.current = abort;
    const show = (step: Step, progress = 0) => setUpload({ name: file.name, step, progress });

    show("preparing");
    setAnnouncement("Getting ready to upload.");
    try {
      const ticket = await api.requestCvUpload({
        filename: file.name,
        content_type: check.contentType,
        size: file.size,
      });
      if (abort.signal.aborted) throw new UploadAborted();
      show("uploading");
      setAnnouncement("Uploading your CV.");
      await uploadCv(ticket, file, (progress) => show("uploading", progress), abort.signal);
      if (abort.signal.aborted) throw new UploadAborted();
      show("finishing", 1);
      const profile = await api.confirmCv();
      onChange(profile);
      setAnnouncement("Your CV is saved.");
      toast.show("Your CV is saved.", "success");
    } catch (failure) {
      if (failure instanceof UploadAborted) {
        setAnnouncement("Upload cancelled.");
      } else {
        const message = messageFor(failure);
        setError(message);
        setAnnouncement(message);
        // A link that ran out or a dropped connection is worth another go with the same file.
        const canRetry =
          failure instanceof UploadFailed ||
          (failure instanceof ApiError && failure.code !== "rate_limited" && failure.status !== 422);
        setRetryFile(canRetry ? file : null);
      }
    } finally {
      controller.current = null;
      setUpload(null);
      focusLater("cv-choose");
    }
  }

  function onPick(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ""; // so choosing the same file again still counts
    if (file) void start(file);
  }

  function onDrop(event: React.DragEvent) {
    event.preventDefault();
    setDragging(false);
    if (upload) return;
    const file = event.dataTransfer.files?.[0];
    if (file) void start(file);
  }

  async function download() {
    setBusy("download");
    try {
      const { download_url } = await api.cvDownloadUrl();
      openLink(download_url);
    } catch (failure) {
      toast.show(messageFor(failure), "error");
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    setBusy("remove");
    setError(null);
    try {
      await api.deleteCv();
      onChange(await api.getSeekerProfile());
      setAsking(false);
      toast.show("Your CV was removed.", "success");
      focusLater("cv-choose");
    } catch (failure) {
      setError(messageFor(failure));
    } finally {
      setBusy(null);
    }
  }

  const uploading = upload !== null;
  const percent = upload ? Math.round(upload.progress * 100) : 0;

  return (
    <section
      id="cv"
      role="group"
      aria-labelledby="cv-title"
      onDragOver={(event) => {
        event.preventDefault();
        if (!uploading) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      className={`flex scroll-mt-6 flex-col gap-4 rounded-card-lg border bg-card-warm p-5 shadow-card-soft outline-2 outline-offset-[-6px] transition-[outline-color] duration-(--motion-duration) ease-calm sm:p-6 ${
        dragging ? "border-accent outline-accent outline-dashed" : "border-card-edge outline-transparent"
      }`}
    >
      <div className="flex items-center gap-3">
        <GlossTile tone="teal" className="size-10 rounded-[0.875rem]">
          <FileIcon width={20} height={20} strokeWidth={2} />
        </GlossTile>
        <div className="min-w-0">
          <h2 id="cv-title" className="font-editorial text-[1.5rem] leading-tight">
            Your CV
          </h2>
          <p className="text-small text-ink-soft">
            PDF or Word (.docx), up to 5 MB.
            <span className="hidden [@media(hover:hover)_and_(pointer:fine)]:inline"> Or drop it here.</span>
          </p>
        </div>
      </div>

      {cv ? (
        <div className="rise-in flex items-center gap-3 rounded-[1.25rem] border border-card-edge bg-surface p-4">
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium" title={cv.filename}>
              {cv.filename}
            </p>
            <p className="text-small text-ink-soft">
              {kindOf(cv.filename)} · {formatSize(cv.size)} · Added {formatAdded(cv.uploaded_at)}
            </p>
          </div>
        </div>
      ) : null}

      {upload ? (
        <div className="rise-in flex flex-col gap-3">
          <div className="flex items-baseline justify-between gap-3">
            <p className="min-w-0 flex-1 truncate font-medium" title={upload.name}>
              {upload.name}
            </p>
            <p className="text-small text-ink-soft">
              {upload.step === "preparing" ? "Getting ready…" : upload.step === "finishing" ? "Saving…" : `${percent}%`}
            </p>
          </div>
          <div
            role="progressbar"
            aria-label="CV upload"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="h-2 overflow-hidden rounded-pill bg-hairline"
          >
            <div
              className="h-full w-full origin-left rounded-pill bg-accent transition-transform duration-(--motion-duration) ease-calm"
              style={{ transform: `scaleX(${upload.progress})` }}
            />
          </div>
          <div>
            <Button
              variant="quiet"
              className="press -ml-3"
              onClick={() => controller.current?.abort()}
              disabled={upload.step === "finishing"}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : asking ? (
        <div className="rise-in flex flex-col gap-3" role="group" aria-label="Remove your CV">
          <p>Remove this CV? Your profile score goes down by 10.</p>
          <div className="flex flex-wrap gap-2">
            <Button id="cv-confirm-remove" className="press" loading={busy === "remove"} onClick={() => void remove()}>
              Yes, remove it
            </Button>
            <Button variant="quiet" className="press" disabled={busy === "remove"} onClick={() => { setAsking(false); focusLater("cv-remove"); }}>
              Keep it
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button id="cv-choose" variant={cv ? "secondary" : "primary"} className="press" onClick={() => picker.current?.click()}>
            {cv ? "Replace CV" : "Choose a file"}
          </Button>
          {retryFile ? (
            <Button variant="secondary" className="press" onClick={() => void start(retryFile)}>
              Try again
            </Button>
          ) : null}
          {cv ? (
            <>
              <Button variant="secondary" className="press" loading={busy === "download"} onClick={() => void download()}>
                Download
              </Button>
              <Button
                id="cv-remove"
                variant="quiet"
                className="press"
                onClick={() => {
                  setAsking(true);
                  focusLater("cv-confirm-remove");
                }}
              >
                Remove
              </Button>
            </>
          ) : null}
        </div>
      )}

      {error ? (
        <p role="alert" className="rise-in rounded-control bg-danger-tint p-4 text-small text-danger">
          {error}
        </p>
      ) : null}

      {/* Spoken updates only. The visible percentage is not read out on every change. */}
      <p role="status" className="sr-only">
        {announcement}
      </p>

      <input
        ref={picker}
        type="file"
        accept={PICK_ACCEPT}
        onChange={onPick}
        className="sr-only"
        tabIndex={-1}
        aria-label="Choose a CV file"
      />
    </section>
  );
}
