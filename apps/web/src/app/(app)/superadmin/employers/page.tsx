import type { Metadata } from "next";
import { EmployersPage } from "@/features/superadmin/EmployersPage";

export const metadata: Metadata = { title: "Employers · Apptitude" };

export default function SuperadminEmployersPage() {
  return <EmployersPage />;
}
