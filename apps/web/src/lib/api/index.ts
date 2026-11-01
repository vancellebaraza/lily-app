import { createApi } from "./client";
import { createBrowserStore, createMockFetch } from "./mock";

export { ApiError } from "./client";
export type { Api } from "./client";
export * from "./types";

/** "mock" (the default) needs no backend. "live" calls /api, which Next forwards to the backend. */
export const apiMode = process.env.NEXT_PUBLIC_API_MODE === "live" ? "live" : "mock";

export const api = createApi(
  apiMode === "live" ? (input, init) => fetch(input, init) : createMockFetch(createBrowserStore()),
);
