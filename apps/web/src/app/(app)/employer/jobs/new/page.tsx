import type { Metadata } from "next";
import { JobFormPage } from "@/features/jobs/JobFormPage";

export const metadata: Metadata = { title: "New job · Lily" };

export default function EmployerNewJobPage() {
  return <JobFormPage id={null} />;
}
