"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

export const COMPANY_QUERY_KEY = ["employer-company"];

/** Loads the employer's company profile. The cache lives in memory only. A new employer gets six empty strings. */
export function useCompany() {
  return useQuery({
    queryKey: COMPANY_QUERY_KEY,
    queryFn: () => api.getCompanyProfile(),
    staleTime: Infinity,
    retry: false,
  });
}
