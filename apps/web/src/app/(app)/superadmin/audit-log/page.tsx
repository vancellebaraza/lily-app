import type { Metadata } from "next";
import { AuditLogPage } from "@/features/superadmin/AuditLogPage";

export const metadata: Metadata = { title: "Audit log · Apptitude" };

export default function SuperadminAuditLogPage() {
  return <AuditLogPage />;
}
