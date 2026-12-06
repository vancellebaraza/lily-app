import type { Metadata } from "next";
import { Suspense } from "react";
import { CandidatePage } from "@/features/talent/CandidatePage";

export const metadata: Metadata = { title: "Candidate · Apptitude" };

export default async function EmployerCandidatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense fallback={<p role="status" className="sr-only">Loading…</p>}>
      <CandidatePage id={id} />
    </Suspense>
  );
}
