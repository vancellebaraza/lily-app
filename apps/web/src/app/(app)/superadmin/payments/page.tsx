import type { Metadata } from "next";
import { PaymentsPage } from "@/features/superadmin/PaymentsPage";

export const metadata: Metadata = { title: "Payments · Apptitude" };

export default function SuperadminPaymentsPage() {
  return <PaymentsPage />;
}
