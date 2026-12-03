import type { Metadata } from "next";
import { Suspense } from "react";
import { TalentSearchPage } from "@/features/talent/TalentSearchPage";

export const metadata: Metadata = { title: "Find talent · Apptitude" };

export default function EmployerTalentPage() {
  return (
    <Suspense fallback={<p role="status" className="sr-only">Loading…</p>}>
      <TalentSearchPage />
    </Suspense>
  );
}
