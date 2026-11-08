"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import type { SearchParams } from "@/lib/api";

export const searchKey = (params: SearchParams) => ["talent", "search", params] as const;
export const candidateKey = (id: string) => ["talent", "candidate", id] as const;
export const contactKey = (id: string) => ["talent", "contact", id] as const;

/** Ranked results, one page at a time. The cursor is the API's own and is never read. */
export function useCandidateSearch(params: SearchParams, enabled = true) {
  return useInfiniteQuery({
    enabled,
    queryKey: searchKey(params),
    queryFn: ({ pageParam }) => api.searchCandidates(params, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    staleTime: 30_000,
    retry: false,
  });
}

/**
 * The candidate, read again whenever the window gets focus or the page is opened. That is how a payment
 * that finished late (after the waiting screen was closed) turns into an unlocked profile.
 */
export function useCandidate(id: string) {
  return useQuery({
    queryKey: candidateKey(id),
    queryFn: () => api.getCandidate(id),
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnMount: "always",
    retry: false,
  });
}

/** Only asked for once the candidate says `unlocked`; the API refuses it before that. */
export function useContact(id: string, unlocked: boolean) {
  return useQuery({
    queryKey: contactKey(id),
    queryFn: () => api.getCandidateContact(id),
    enabled: unlocked,
    staleTime: 60_000,
    retry: false,
  });
}

export function useUnlockPrice() {
  return useQuery({ queryKey: ["talent", "price"], queryFn: () => api.getUnlockPrice(), staleTime: 5 * 60_000, retry: false });
}

/** A sentence for a failed read: busy, or just failed. */
export function readFailure(error: unknown, what: string): string {
  if (error instanceof ApiError && error.status === 429) {
    const wait = error.retryAfter;
    return wait ? `Too many requests. Please wait ${wait} ${wait === 1 ? "second" : "seconds"} and try again.` : "Too many requests. Please wait a moment and try again.";
  }
  return `We couldn’t load ${what}. Check your connection, then try again.`;
}
