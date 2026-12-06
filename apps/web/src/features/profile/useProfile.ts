"use client";

import { QueryClient, QueryClientContext, useQuery } from "@tanstack/react-query";
import { useContext } from "react";
import { api, ApiError } from "@/lib/api";
import type { Role, SeekerProfile } from "@/lib/api/types";

export const PROFILE_QUERY_KEY = ["seeker-profile"];

const BLANK: SeekerProfile = {
  headline: "",
  summary: "",
  location: "",
  expected_salary: null,
  availability: "now",
  skills: [],
  experience: [],
  education: [],
  completeness: 0,
  cv: null,
  photo: null,
};

/** Loads the seeker's profile. The cache lives in memory only. A new seeker with no profile yet gets a blank one. */
const profileQuery = {
  queryKey: PROFILE_QUERY_KEY,
  queryFn: async (): Promise<SeekerProfile> => {
    try {
      return await api.getSeekerProfile();
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return BLANK;
      throw error;
    }
  },
  staleTime: Infinity,
  retry: false,
} as const;

export function useProfile() {
  return useQuery(profileQuery);
}

/** Used only when the shell is drawn with no query client (some tests): `enabled` is false then, so it never fetches. */
const idle = new QueryClient();

/**
 * The job seeker's photo for the sidebar and top bar. It shares the profile's cache, so the avatar
 * changes the moment a new photo is saved. Other roles have no photo yet: null, and no request.
 */
export function useAccountPhoto(role: Role | null): string | null {
  const client = useContext(QueryClientContext);
  const query = useQuery({ ...profileQuery, enabled: role === "seeker" && client !== undefined }, client ?? idle);
  return query.data?.photo?.url ?? null;
}
