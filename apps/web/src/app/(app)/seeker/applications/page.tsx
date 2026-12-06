import type { Metadata } from "next";
import { ApplicationsPage } from "@/features/seekerjobs/ApplicationsPage";

export const metadata: Metadata = { title: "Applications · Apptitude" };

export default function SeekerApplicationsPage() {
  return <ApplicationsPage />;
}
