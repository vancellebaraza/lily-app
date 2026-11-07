import type { Metadata } from "next";
import { AdminHome } from "@/features/admin/AdminHome";

export const metadata: Metadata = { title: "Overview · Lily" };

export default function AdminHomePage() {
  return <AdminHome />;
}
