import type { Metadata } from "next";
import { Suspense } from "react";
import { PaymentsPage } from "@/features/adminpayments/PaymentsPage";

export const metadata: Metadata = { title: "Payments · Apptitude" };

export default function AdminPaymentsPage() {
  return (
    <Suspense fallback={<p role="status" className="sr-only">Loading…</p>}>
      <PaymentsPage />
    </Suspense>
  );
}
