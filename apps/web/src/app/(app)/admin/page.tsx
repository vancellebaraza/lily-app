import type { Metadata } from "next";
import { AdminHome } from "@/features/admin/AdminHome";

export const metadata: Metadata = { title: "Overview · Apptitude" };

export default function AdminHomePage() {
  return <AdminHome />;
}
