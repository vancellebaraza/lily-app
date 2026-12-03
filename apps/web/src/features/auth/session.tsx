"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo } from "react";
import { api, ApiError } from "@/lib/api";
import type { User } from "@/lib/api";
import { LOGIN_PATH, PENDING_PATH } from "./routes";

const SESSION_KEY = ["session"];

type SessionState = {
  /** Still asking the server who is signed in. */
  loading: boolean;
  /** The server could not be reached. */
  failed: boolean;
  user: User | null;
  retry: () => void;
  /** Call after a login or signup so the app knows the person right away. */
  setUser: (user: User) => void;
  logout: () => Promise<void>;
  /** Ask the server who is signed in again, for example after the email gets verified. */
  refresh: () => void;
  /** The server ended the session (a password reset does this). */
  clearUser: () => void;
};

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const router = useRouter();

  const query = useQuery({
    queryKey: SESSION_KEY,
    queryFn: async (): Promise<User | null> => {
      try {
        return (await api.me()).user;
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
    staleTime: Infinity,
    retry: false,
  });

  // A 401 from any other call means the session ended. A 403 not_approved means wait.
  useEffect(() => {
    api.setErrorHandlers({
      onUnauthenticated: () => {
        queryClient.setQueryData(SESSION_KEY, null);
        router.replace(LOGIN_PATH);
      },
      onNotApproved: () => router.replace(PENDING_PATH),
    });
  }, [queryClient, router]);

  const setUser = useCallback(
    (user: User) => {
      // A different person (for example after a session ran out and someone else signed in on this
      // tab) must never see the last person's cached data, such as their profile or photo.
      const previous = queryClient.getQueryData<User | null>(SESSION_KEY);
      if (previous?.id !== user.id) queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== SESSION_KEY[0] });
      queryClient.setQueryData(SESSION_KEY, user);
    },
    [queryClient],
  );

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: SESSION_KEY });
  }, [queryClient]);

  const clearUser = useCallback(() => {
    api.forgetSession();
    queryClient.setQueryData(SESSION_KEY, null);
  }, [queryClient]);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch (error) {
      // Already signed out is fine. Anything else should be seen by the caller.
      if (!(error instanceof ApiError && error.status === 401)) throw error;
    }
    queryClient.setQueryData(SESSION_KEY, null);
    queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== SESSION_KEY[0] });
    router.replace(LOGIN_PATH);
  }, [queryClient, router]);

  const value = useMemo<SessionState>(
    () => ({
      loading: query.isPending,
      failed: query.isError,
      user: query.data ?? null,
      retry: () => void query.refetch(),
      setUser,
      logout,
      refresh,
      clearUser,
    }),
    [query, setUser, logout, refresh, clearUser],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionState {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession needs a SessionProvider above it.");
  return value;
}
