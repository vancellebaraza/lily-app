import { createApi } from "./client";
import type { FetchLike } from "./client";
import {
  LINK_EXPIRED_MESSAGE,
  UPLOAD_FAILED_MESSAGE,
  UploadAborted,
  UploadFailed,
  uploadToStorage,
} from "./upload";
import type { Uploader } from "./upload";

export { ApiError } from "./client";
export type { Api } from "./client";
export { UploadAborted, UploadFailed } from "./upload";
export * from "./types";

/** "mock" (the default) needs no backend. "live" calls /api, which Next forwards to the backend. */
export const apiMode = process.env.NEXT_PUBLIC_API_MODE === "live" ? "live" : "mock";

/**
 * The mock is loaded with a dynamic import inside the mock-only branch. NEXT_PUBLIC_API_MODE is
 * fixed at build time, so a live build drops that branch and the mock code is not in its files.
 * `npm run check:live-bundle` proves it.
 */
type Backends = { send: FetchLike; upload: Uploader };

function chooseBackends(): Backends {
  if (process.env.NEXT_PUBLIC_API_MODE === "live") {
    return { send: (input, init) => fetch(input, init), upload: uploadToStorage };
  }

  // Everything below is mock only. It stays after the early return above so a live build drops it,
  // including the dynamic import of the mock.
  let mock: Promise<FetchLike> | null = null;
  const loadMock = () =>
    (mock ??= import("./mock").then(({ createBrowserStore, createMockFetch }) =>
      createMockFetch(createBrowserStore()),
    ));

  return {
    send: async (input, init) => (await loadMock())(input, init),
    // The file goes to a pretend storage link inside the mock, so nothing leaves the machine.
    upload: async (ticket, file, onProgress, signal) => {
      if (signal.aborted) throw new UploadAborted();
      const send = await loadMock();
      // The pretend storage answers at once, so show steady progress to match a real upload.
      for (const step of [0.2, 0.45, 0.7, 0.9]) {
        await new Promise((resolve) => setTimeout(resolve, 120));
        if (signal.aborted) throw new UploadAborted();
        onProgress(step);
      }
      const response = await send(ticket.upload_url, {
        method: ticket.method,
        headers: ticket.headers,
        body: file,
        credentials: "omit",
      });
      if (signal.aborted) throw new UploadAborted();
      if (!response.ok) {
        throw new UploadFailed(response.status === 403 ? LINK_EXPIRED_MESSAGE : UPLOAD_FAILED_MESSAGE);
      }
      onProgress(1);
    },
  };
}

const backends = chooseBackends();
export const api = createApi(backends.send);
/** Sends a CV file to storage with progress. Live it is a real PUT to the link from the API. */
export const uploadCv = backends.upload;
