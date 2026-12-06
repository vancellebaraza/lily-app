"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { AiConsent } from "@/lib/api";

export const CONSENT_KEY = ["ai", "consent"] as const;

export function useAiConsent() {
  return useQuery({ queryKey: CONSENT_KEY, queryFn: () => api.getAiConsent(), staleTime: 30_000, retry: false });
}

/** Records the agreement to the wording the API showed. Works even while the helper is off. */
export function useAgree() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.giveAiConsent(),
    onSuccess: (consent: AiConsent) => client.setQueryData(CONSENT_KEY, consent),
  });
}
