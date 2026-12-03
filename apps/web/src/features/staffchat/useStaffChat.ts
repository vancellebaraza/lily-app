"use client";

import { QueryClient, QueryClientContext, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useContext } from "react";
import { api } from "@/lib/api";
import type { ChatMessage, ChatMessagePage, ChatThread, ChatThreadList } from "@/lib/api";

export const UNREAD_KEY = ["staffchat", "unread"] as const;
export const THREADS_KEY = ["staffchat", "threads"] as const;
export const latestKey = (threadId: string) => ["staffchat", "latest", threadId] as const;

/** How often to ask again. Polling pauses while the tab is hidden and asks at once when it comes back. */
export const POLL = { thread: 4_000, list: 15_000, closed: 60_000 } as const;

const idle = new QueryClient();

/**
 * The number on the chat icon. Every 15 seconds while the chat is on screen, every 60 when it is not.
 * Safe where there is no query client (some shell tests render the frame on its own).
 */
export function useChatUnread(enabled: boolean, open: boolean): number {
  const client = useContext(QueryClientContext);
  const query = useQuery(
    {
      queryKey: UNREAD_KEY,
      queryFn: async () => (await api.getChatUnreadCount()).unread_count,
      enabled: enabled && client !== undefined,
      staleTime: 0,
      refetchInterval: open ? POLL.list : POLL.closed,
      refetchIntervalInBackground: false,
      refetchOnWindowFocus: "always",
      retry: false,
    },
    client ?? idle,
  );
  return query.data ?? 0;
}

/** The thread list. Its unread numbers also set the icon's total, so the two never disagree for long. */
export function useChatThreads() {
  const client = useQueryClient();
  return useQuery({
    queryKey: THREADS_KEY,
    queryFn: async () => {
      const list = await api.listChatThreads();
      client.setQueryData<number>(UNREAD_KEY, list.items.reduce((sum, t) => sum + t.unread_count, 0));
      return list;
    },
    staleTime: 0,
    refetchInterval: POLL.list,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
    retry: false,
  });
}

/** The newest 50 messages of the open thread, asked for every 4 seconds. Earlier ones are loaded by hand. */
export function useLatestMessages(threadId: string | null) {
  return useQuery({
    queryKey: latestKey(threadId ?? "none"),
    queryFn: () => api.listChatMessages(threadId!),
    enabled: threadId !== null,
    staleTime: 0,
    refetchInterval: POLL.thread,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
    retry: false,
  });
}

/** Opening a thread marks it read: its badge and the icon's total drop at once; the server catches up. */
export function useMarkThreadRead() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (threadId: string) => api.readChatThread(threadId),
    onMutate: (threadId) => {
      let cleared = 0;
      client.setQueryData<ChatThreadList>(THREADS_KEY, (list) =>
        list
          ? {
              items: list.items.map((t) => {
                if (t.id !== threadId || t.unread_count === 0) return t;
                cleared += t.unread_count;
                return { ...t, unread_count: 0 };
              }),
            }
          : list,
      );
      if (cleared) client.setQueryData<number>(UNREAD_KEY, (n) => Math.max(0, (n ?? 0) - cleared));
    },
  });
}

/** Sends to the thread, or starts it through the direct route when it has no id yet. */
export function useSendChatMessage() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ thread, body }: { thread: ChatThread; body: string }): Promise<ChatMessage> =>
      thread.id ? api.sendChatMessage(thread.id, body) : api.sendDirectChatMessage(thread.admin_id!, body),
    onSuccess: (message) => {
      // Show it at once at the bottom; the next poll brings the rest in line.
      client.setQueryData<ChatMessagePage>(latestKey(message.thread_id), (page) =>
        page ? { ...page, items: page.items.some((m) => m.id === message.id) ? page.items : [message, ...page.items] } : { items: [message], next_cursor: null },
      );
      void client.invalidateQueries({ queryKey: THREADS_KEY });
    },
  });
}
