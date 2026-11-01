"use client";

import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import type { SeekerProfile } from "@/lib/api/types";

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
};

/** Loads the seeker's profile. The cache lives in memory only. A new seeker with no profile yet gets a blank one. */
export function useProfile() {
  return useQuery({
    queryKey: PROFILE_QUERY_KEY,
    queryFn: async () => {
      try {
        return await api.getSeekerProfile();
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return BLANK;
        throw error;
      }
    },
    staleTime: Infinity,
    retry: false,
  });
}
