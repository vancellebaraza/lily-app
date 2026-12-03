import type { Metadata } from "next";
import { AdminsPage } from "@/features/superadmin/AdminsPage";

export const metadata: Metadata = { title: "Admins · Apptitude" };

export default function SuperadminAdminsPage() {
  return <AdminsPage />;
}
