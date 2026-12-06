"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { AdminAccountInput } from "@/lib/api";

export const adminsKey = ["superadmin", "admins"] as const;

/** Every admin that is not removed, oldest first. */
export function useAdmins() {
  return useQuery({ queryKey: adminsKey, queryFn: () => api.listAdmins(), staleTime: 15_000, retry: false });
}

export type AdminAction = "disable" | "enable" | "remove";

/** Add, disable, enable and remove. Each reads the list again when it settles, so the table is never stale. */
export function useAdminActions() {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: adminsKey });
  const create = useMutation({ mutationFn: (input: AdminAccountInput) => api.createAdmin(input), onSettled: refresh });
  const act = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: AdminAction }): Promise<void> => {
      if (action === "remove") return api.removeAdmin(id);
      await (action === "disable" ? api.disableAdmin(id) : api.enableAdmin(id));
    },
    onSettled: refresh,
  });
  return { create, act };
}
