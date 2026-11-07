"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ApprovalsView } from "./ApprovalsView";

/** Ties the open employer to `?id=` in the address, so Back works and a link can open one directly. */
export function ApprovalsPage() {
  const router = useRouter();
  const pathname = usePathname();
  const selectedId = useSearchParams().get("id");
  return (
    <ApprovalsView
      selectedId={selectedId}
      onSelect={(id) => router.push(id ? `${pathname}?id=${encodeURIComponent(id)}` : pathname, { scroll: false })}
    />
  );
}
