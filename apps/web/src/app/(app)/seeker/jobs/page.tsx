import type { Metadata } from "next";
import { Suspense } from "react";
import { JobsBoardPage } from "@/features/seekerjobs/JobsBoardPage";

export const metadata: Metadata = { title: "Jobs · Apptitude" };

export default function SeekerJobsPage() {
  return (
    <Suspense fallback={<p role="status" className="sr-only">Loading…</p>}>
      <JobsBoardPage />
    </Suspense>
  );
}
