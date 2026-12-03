"use client";

import {
  QueryClient,
  QueryClientContext,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { useContext } from "react";
import { api } from "@/lib/api";
import type { Announcement, AnnouncementInput, AnnouncementPage, Role, SeekerAnnouncementPage } from "@/lib/api";

/** Staff: the sent list. Seekers: their list, and the number for the bell. */
export const STAFF_KEY = ["announcements", "staff"] as const;
export const MINE_KEY = ["announcements", "mine"] as const;
export const UNREAD_KEY = ["announcements", "unread"] as const;

/** How often the bell asks again while the tab is open (it also asks when the tab gets focus back). */
export const UNREAD_POLL_MS = 60_000;

// ---- staff -------------------------------------------------------------------------------------

export function useStaffAnnouncements() {
  return useInfiniteQuery({
    queryKey: STAFF_KEY,
    queryFn: ({ pageParam }) => api.listAnnouncements(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    staleTime: 0,
    refetchOnMount: "always",
    retry: false,
  });
}

type StaffPages = InfiniteData<AnnouncementPage, string | null>;

export function useCreateAnnouncement() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: AnnouncementInput) => api.createAnnouncement(input),
    onSuccess: (made) => {
      // Show it at the top at once; the refetch then brings the list in line with the server.
      client.setQueryData<StaffPages>(STAFF_KEY, (data) =>
        data ? { ...data, pages: data.pages.map((page, i) => (i === 0 ? { ...page, items: [made, ...page.items] } : page)) } : data,
      );
      void client.invalidateQueries({ queryKey: STAFF_KEY });
    },
  });
}

/** Removed ones leave the list straight away; if the server says no, they come back. */
export function useRemoveAnnouncement() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (announcement: Announcement) => api.removeAnnouncement(announcement.id),
    onMutate: async (announcement) => {
      await client.cancelQueries({ queryKey: STAFF_KEY });
      const before = client.getQueryData<StaffPages>(STAFF_KEY);
      client.setQueryData<StaffPages>(STAFF_KEY, (data) =>
        data ? { ...data, pages: data.pages.map((page) => ({ ...page, items: page.items.filter((a) => a.id !== announcement.id) })) } : data,
      );
      return { before };
    },
    onError: (_error, _announcement, context) => {
      if (context?.before) client.setQueryData(STAFF_KEY, context.before);
    },
    onSettled: () => void client.invalidateQueries({ queryKey: STAFF_KEY }),
  });
}

// ---- job seekers -------------------------------------------------------------------------------

export function useMyAnnouncements() {
  const client = useQueryClient();
  return useInfiniteQuery({
    queryKey: MINE_KEY,
    queryFn: async ({ pageParam }) => {
      const page = await api.listMyAnnouncements(pageParam);
      // Every page carries the true total, so the bell follows the list.
      client.setQueryData<number>(UNREAD_KEY, page.unread_count);
      return page;
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    staleTime: 0,
    refetchOnMount: "always",
    retry: false,
  });
}

const idle = new QueryClient();

/**
 * The number on the bell. Asks for one announcement just to read `unread_count`. Polls every minute
 * while the tab is open and again when it gets focus back. Off for anyone but a job seeker, and safe to
 * call where there is no query client (some shell tests render the frame on its own).
 */
export function useUnreadAnnouncements(role: Role | null): number {
  const client = useContext(QueryClientContext);
  const query = useQuery(
    {
      queryKey: UNREAD_KEY,
      queryFn: async () => (await api.listMyAnnouncements(null, 1)).unread_count,
      enabled: role === "seeker" && client !== undefined,
      staleTime: 0,
      refetchInterval: UNREAD_POLL_MS,
      refetchIntervalInBackground: false,
      refetchOnWindowFocus: "always",
      retry: false,
    },
    client ?? idle,
  );
  return query.data ?? 0;
}

type MinePages = InfiniteData<SeekerAnnouncementPage, string | null>;

function markInCache(client: QueryClient, isRead: (id: string) => boolean) {
  let newlyRead = 0;
  client.setQueryData<MinePages>(MINE_KEY, (data) => {
    if (!data) return data;
    const pages = data.pages.map((page) => ({
      ...page,
      items: page.items.map((a) => {
        if (a.read || !isRead(a.id)) return a;
        newlyRead += 1;
        return { ...a, read: true };
      }),
    }));
    return { ...data, pages: pages.map((page) => ({ ...page, unread_count: Math.max(0, page.unread_count - newlyRead) })) };
  });
  return newlyRead;
}

/** Opening one marks it read. The dot and the bell change at once; the server catches up. */
export function useMarkRead() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.readAnnouncement(id),
    onMutate: (id) => {
      const changed = markInCache(client, (other) => other === id);
      if (changed) client.setQueryData<number>(UNREAD_KEY, (n) => Math.max(0, (n ?? 0) - changed));
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: UNREAD_KEY });
      void client.invalidateQueries({ queryKey: MINE_KEY });
    },
  });
}

export function useMarkAllRead() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.readAllAnnouncements(),
    onMutate: () => {
      markInCache(client, () => true);
      client.setQueryData<number>(UNREAD_KEY, 0);
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: UNREAD_KEY });
      void client.invalidateQueries({ queryKey: MINE_KEY });
    },
  });
}
