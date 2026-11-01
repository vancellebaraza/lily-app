import { createApi } from "./client";
import type { FetchLike } from "./client";

export { ApiError } from "./client";
export type { Api } from "./client";
export * from "./types";

/** "mock" (the default) needs no backend. "live" calls /api, which Next forwards to the backend. */
export const apiMode = process.env.NEXT_PUBLIC_API_MODE === "live" ? "live" : "mock";

/**
 * The mock is loaded with a dynamic import inside the mock-only branch. NEXT_PUBLIC_API_MODE is
 * fixed at build time, so a live build drops that branch and the mock code is not in its files.
 * `npm run check:live-bundle` proves it.
 */
function chooseFetch(): FetchLike {
  if (process.env.NEXT_PUBLIC_API_MODE === "live") {
    return (input, init) => fetch(input, init);
  }
  let mock: Promise<FetchLike> | null = null;
  return async (input, init) => {
    mock ??= import("./mock").then(({ createBrowserStore, createMockFetch }) =>
      createMockFetch(createBrowserStore()),
    );
    return (await mock)(input, init);
  };
}

export const api = createApi(chooseFetch());
