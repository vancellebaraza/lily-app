import type { Metadata } from "next";
import { Suspense } from "react";
import { CvHelperPage } from "@/features/cvhelper/CvHelperPage";

export const metadata: Metadata = { title: "CV helper · Lily" };

export default function SeekerCvHelperPage() {
  return (
    <Suspense fallback={<p role="status" className="sr-only">Loading…</p>}>
      <CvHelperPage />
    </Suspense>
  );
}
