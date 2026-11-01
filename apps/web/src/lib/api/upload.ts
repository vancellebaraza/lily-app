import type { CvUploadTicket } from "./types";

/** The person (or the page) stopped the upload on purpose. Not an error to show. */
export class UploadAborted extends Error {
  constructor() {
    super("Upload cancelled.");
    this.name = "UploadAborted";
  }
}

/** The file did not reach storage. `message` is plain text that is safe to show. */
export class UploadFailed extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UploadFailed";
  }
}

/** Sends the file to the one-time storage link and reports progress as a number from 0 to 1. */
export type Uploader = (
  ticket: CvUploadTicket,
  file: Blob,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
) => Promise<void>;

export const LINK_EXPIRED_MESSAGE = "Upload failed. Try again."; // a new link is asked for on retry
export const UPLOAD_FAILED_MESSAGE = "Upload failed. Try again.";

/**
 * The real upload. It goes straight to storage with no cookies and no CSRF header, because the
 * link already carries its own permission. XMLHttpRequest is used because fetch cannot report progress.
 */
export const uploadToStorage: Uploader = (ticket, file, onProgress, signal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new UploadAborted());
      return;
    }
    const request = new XMLHttpRequest();
    request.open(ticket.method, ticket.upload_url);
    // No cookies go to storage: the link carries its own permission.
    request.withCredentials = false;
    for (const [name, value] of Object.entries(ticket.headers)) request.setRequestHeader(name, value);

    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
    };
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) {
        onProgress(1);
        resolve();
      } else if (request.status === 403) {
        reject(new UploadFailed(LINK_EXPIRED_MESSAGE));
      } else {
        reject(new UploadFailed(UPLOAD_FAILED_MESSAGE));
      }
    };
    request.onerror = () => reject(new UploadFailed(UPLOAD_FAILED_MESSAGE));
    request.ontimeout = () => reject(new UploadFailed(UPLOAD_FAILED_MESSAGE));
    request.onabort = () => reject(new UploadAborted());
    signal.addEventListener("abort", () => request.abort(), { once: true });

    request.send(file);
  });
