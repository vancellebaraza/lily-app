"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { AdminPaymentFilter } from "@/lib/api";

export const paymentsKey = (status: AdminPaymentFilter | null) => ["admin", "payments", status ?? "all"] as const;

/** Payments newest first, one page at a time. The cursor is the API's own and is never read. */
export function useAdminPayments(status: AdminPaymentFilter | null) {
  return useInfiniteQuery({
    queryKey: paymentsKey(status),
    queryFn: ({ pageParam }) => api.listAdminPayments(status, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    staleTime: 15_000,
    retry: false,
  });
}

/** How many payments are held for a person: the API sends the total with every page, so one row is enough. */
export function useReviewCount() {
  return useQuery({
    queryKey: ["admin", "payments", "review-count"],
    queryFn: async () => (await api.listAdminPayments("needs_review", null, 1)).needs_review_count,
    staleTime: 15_000,
    retry: false,
  });
}
