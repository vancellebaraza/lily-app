"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Job, JobInput } from "@/lib/api";

export const JOBS_KEY = ["employer", "jobs"] as const;
export const jobKey = (id: string) => ["employer", "job", id] as const;
export const PICKER_KEY = ["employer", "jobs", "published"] as const;

/** The employer's jobs, newest first, a page at a time. The cursor is the API's own and is never read. */
export function useJobList() {
  return useInfiniteQuery({
    queryKey: JOBS_KEY,
    queryFn: ({ pageParam }) => api.listJobs(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    staleTime: 0,
    refetchOnMount: "always",
    retry: false,
  });
}

/** One job, read again each time the screen opens so a change made elsewhere shows. */
export function useJob(id: string | null) {
  return useQuery({
    queryKey: jobKey(id ?? "new"),
    queryFn: () => api.getJob(id as string),
    enabled: id !== null,
    staleTime: 0,
    refetchOnMount: "always",
    retry: false,
  });
}

/** Every job, to count them on the home card. `capped` means there were more than we read. */
export function useAllJobs() {
  return useQuery({
    queryKey: [...JOBS_KEY, "all"] as const,
    queryFn: () => api.listAllJobs(),
    staleTime: 0,
    refetchOnMount: "always",
    retry: false,
  });
}

/** The jobs a search can be matched to: published ones only. */
export function usePublishedJobs() {
  return useQuery({
    queryKey: PICKER_KEY,
    queryFn: async () => (await api.listAllJobs()).items.filter((job) => job.status === "open"),
    staleTime: 30_000,
    retry: false,
  });
}

/** Saves, publishes and closes. Each one refreshes the list and the open job. */
export function useJobActions() {
  const client = useQueryClient();
  const settle = (job: Job) => {
    client.setQueryData(jobKey(job.id), job);
    void client.invalidateQueries({ queryKey: JOBS_KEY });
  };
  return {
    create: useMutation({ mutationFn: (input: JobInput) => api.createJob(input), onSuccess: settle }),
    update: useMutation({ mutationFn: (v: { id: string; input: JobInput }) => api.updateJob(v.id, v.input), onSuccess: settle }),
    publish: useMutation({ mutationFn: (id: string) => api.publishJob(id), onSuccess: settle }),
    close: useMutation({ mutationFn: (id: string) => api.closeJob(id), onSuccess: settle }),
    /** After a 409: read the job again so the screen shows what it is now. */
    refresh: (id: string) => client.invalidateQueries({ queryKey: jobKey(id) }),
  };
}
