import type { Metadata } from "next";
import { SuperadminHome } from "@/features/superadmin/SuperadminHome";

export const metadata: Metadata = { title: "Overview · Apptitude" };

export default function SuperadminHomePage() {
  return <SuperadminHome />;
}
