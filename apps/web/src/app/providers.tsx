"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { ToastProvider } from "@/components/ui/Toast";
import { SessionProvider } from "@/features/auth/session";
import { PwaBoot } from "@/features/pwa/PwaBoot";

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <SessionProvider>{children}</SessionProvider>
        <PwaBoot />
      </ToastProvider>
    </QueryClientProvider>
  );
}
