"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Application, JobBrowseParams, MyApplication, PublicJobDetail } from "@/lib/api";

export const browseKey = (params: JobBrowseParams) => ["seeker", "jobs", "browse", params] as const;
export const publicJobKey = (id: string) => ["seeker", "jobs", "one", id] as const;
export const JOB_COUNT_KEY = ["seeker", "jobs", "count"] as const;
export const APPLICATIONS_KEY = ["seeker", "applications"] as const;
/** Every application, for the home card's numbers and to know which jobs were already applied for. */
export const ALL_APPLICATIONS_KEY = [...APPLICATIONS_KEY, "all"] as const;
const LIST_KEY = [...APPLICATIONS_KEY, "list"] as const;

type AllApplications = { items: MyApplication[]; capped: boolean };

/** Open jobs, newest first, a page at a time. The cursor is the API's own and is never read. */
export function useJobBrowse(params: JobBrowseParams) {
  return useInfiniteQuery({
    queryKey: browseKey(params),
    queryFn: ({ pageParam }) => api.browseJobs(params, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    // Another employer may publish or close a job at any moment: read again whenever the page opens.
    staleTime: 0,
    refetchOnMount: "always",
    retry: false,
  });
}

/** One open job. A closed or removed job is a 404, which the page reads as "no longer open". */
export function usePublicJob(id: string) {
  return useQuery({ queryKey: publicJobKey(id), queryFn: () => api.getPublicJob(id), staleTime: 0, refetchOnMount: "always", retry: false });
}

/** How many open jobs there are (one page of 100; `capped` means more). */
export function useOpenJobCount() {
  return useQuery({ queryKey: JOB_COUNT_KEY, queryFn: () => api.countOpenJobs(), staleTime: 0, refetchOnMount: "always", retry: false });
}

/** The seeker's own applications, newest first, a page at a time. */
export function useMyApplications() {
  return useInfiniteQuery({
    queryKey: LIST_KEY,
    queryFn: ({ pageParam }) => api.listMyApplications(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    staleTime: 0,
    refetchOnMount: "always",
    retry: false,
  });
}

/** All of them, read in pages of 100. */
export function useAllApplications() {
  return useQuery({ queryKey: ALL_APPLICATIONS_KEY, queryFn: () => api.listAllMyApplications(), staleTime: 0, refetchOnMount: "always", retry: false });
}

/** The application for one job, if the seeker has one. `known` is false until the list has loaded. */
export function useAppliedTo(jobId: string): { known: boolean; application: MyApplication | undefined } {
  const all = useAllApplications();
  return { known: all.isSuccess || all.isError, application: all.data?.items.find((row) => row.job_id === jobId) };
}

/**
 * Sends the application. When it works (201) the cached list is changed on the spot, so the page shows
 * "Applied" at once; the other lists are read again. On a 409 the list is read again so it shows too.
 */
export function useApply(job: Pick<PublicJobDetail, "id" | "title" | "company_name">) {
  const client = useQueryClient();
  const remember = (application: Application, refresh = true) => {
    client.setQueryData<AllApplications>(ALL_APPLICATIONS_KEY, (old) => {
      const row: MyApplication = { ...application, job_title: job.title, company_name: job.company_name, job_status: "open" };
      const rest = (old?.items ?? []).filter((item) => item.job_id !== job.id);
      return { items: [row, ...rest], capped: old?.capped ?? false };
    });
    if (refresh) void client.invalidateQueries({ queryKey: LIST_KEY });
  };
  return useMutation({
    mutationFn: () => api.applyToJob(job.id),
    onSuccess: (application) => remember(application),
    onError: (error) => {
      // A 409 means it is already in. Show "Applied" at once (the date is unknown until the list is read again).
      if ((error as { status?: number }).status === 409) remember({ id: "", job_id: job.id, status: "submitted", created_at: "" }, false);
      void client.invalidateQueries({ queryKey: ALL_APPLICATIONS_KEY });
      void client.invalidateQueries({ queryKey: LIST_KEY });
      // A 404 means the job closed: the board and its count are out of date too.
      if ((error as { status?: number }).status === 404) void client.invalidateQueries({ queryKey: ["seeker", "jobs"] });
    },
  });
}
