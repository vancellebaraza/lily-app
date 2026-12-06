import type { Metadata } from "next";
import { PendingApproval } from "@/features/auth/PendingApproval";

export const metadata: Metadata = { title: "Waiting for approval · Apptitude" };

export default function PendingApprovalPage() {
  return <PendingApproval />;
}
