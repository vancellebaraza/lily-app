import type { Metadata } from "next";
import { JobsPage } from "@/features/jobs/JobsPage";

export const metadata: Metadata = { title: "Your jobs · Apptitude" };

export default function EmployerJobsPage() {
  return <JobsPage />;
}
