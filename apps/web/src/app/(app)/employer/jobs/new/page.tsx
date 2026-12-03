import type { Metadata } from "next";
import { JobFormPage } from "@/features/jobs/JobFormPage";

export const metadata: Metadata = { title: "New job · Apptitude" };

export default function EmployerNewJobPage() {
  return <JobFormPage id={null} />;
}
