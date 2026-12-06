"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { api, apiMode } from "@/lib/api";
import type { Approval, Decision } from "@/lib/api";

type List = { items: Approval[]; capped: boolean };

const APPROVALS = ["admin", "approvals"] as const;
export const approvalsKey = (status: Decision) => [...APPROVALS, status] as const;

/**
 * Every employer with this status, newest first. Short stale time: new sign-ups arrive while an admin
 * has the page open, and the list is read again when the window gets focus.
 */
export function useApprovals(status: Decision) {
  return useQuery({
    queryKey: approvalsKey(status),
    queryFn: () => api.listApprovals(status),
    staleTime: 15_000,
    retry: false,
  });
}

/** Paid contact unlocks, counted from the payments list. */
export function useUnlockCount() {
  return useQuery({ queryKey: ["admin", "unlocks"], queryFn: () => api.countUnlocks(), staleTime: 30_000, retry: false });
}

/** There is no live endpoint for this yet (see CONTRACT-ISSUES.md), so live mode never asks. */
export const SEEKER_COUNT_AVAILABLE = apiMode === "mock";

export function useSeekerCount() {
  return useQuery({
    queryKey: ["admin", "seekers"],
    queryFn: () => api.countSeekers(),
    enabled: SEEKER_COUNT_AVAILABLE,
    staleTime: 30_000,
    retry: false,
  });
}

const newestFirst = (list: Approval[], status: Decision) => {
  const when = (a: Approval) => (status === "pending" ? a.created_at : (a.decided_at ?? a.created_at));
  return [...list].sort((a, b) => when(b).localeCompare(when(a)));
};

/**
 * Right after a decision: take the employer out of the list they were in and put them in the list they
 * now belong to (when that list is already loaded), so the screen is right before the refetch lands.
 */
export function applyDecision(client: QueryClient, updated: Approval) {
  for (const status of ["pending", "approved", "rejected"] as const) {
    client.setQueryData<List>(approvalsKey(status), (old) => {
      if (!old) return old;
      const rest = old.items.filter((item) => item.user_id !== updated.user_id);
      return { ...old, items: status === updated.status ? newestFirst([...rest, updated], status) : rest };
    });
  }
  void client.invalidateQueries({ queryKey: APPROVALS });
}

export type DecisionInput = { userId: string; to: "approved" | "rejected"; reason?: string };

/** Approve or reject. A failure leaves the lists as they were, apart from a refetch. */
export function useDecision() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, to, reason }: DecisionInput) =>
      to === "approved" ? api.approveEmployer(userId, reason) : api.rejectEmployer(userId, reason ?? ""),
    onSuccess: (updated) => applyDecision(client, updated),
    // A 404 or 409 usually means somebody else got there first: read the lists again.
    onError: () => void client.invalidateQueries({ queryKey: APPROVALS }),
  });
}

/** The name to show for an employer. The contact person is always shown beside it, so an unnamed company says so. */
export function companyName(approval: Approval): string {
  return approval.company.company_name.trim() || "Company name not given";
}
