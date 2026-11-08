"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

export const applicantsKey = (jobId: string) => ["employer", "applicants", jobId] as const;

/** Who applied for one job, newest first, a page at a time. The cursor is the API's own and is never read. */
export function useApplicants(jobId: string) {
  return useInfiniteQuery({
    queryKey: applicantsKey(jobId),
    queryFn: ({ pageParam }) => api.listApplicants(jobId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    staleTime: 0,
    refetchOnMount: "always",
    retry: false,
  });
}
