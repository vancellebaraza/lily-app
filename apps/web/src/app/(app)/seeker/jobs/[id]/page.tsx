import type { Metadata } from "next";
import { Suspense } from "react";
import { JobDetailPage } from "@/features/seekerjobs/JobDetailPage";

export const metadata: Metadata = { title: "Job · Apptitude" };

export default async function SeekerJobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense fallback={<p role="status" className="sr-only">Loading…</p>}>
      <JobDetailPage id={id} />
    </Suspense>
  );
}
