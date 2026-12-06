import type { Metadata } from "next";
import { Suspense } from "react";
import { ApprovalsPage } from "@/features/admin/ApprovalsPage";

export const metadata: Metadata = { title: "Approvals · Apptitude" };

export default function AdminApprovalsPage() {
  return (
    <Suspense fallback={<p role="status" className="sr-only">Loading…</p>}>
      <ApprovalsPage />
    </Suspense>
  );
}
