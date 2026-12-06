import type { Metadata } from "next";
import { JobFormPage } from "@/features/jobs/JobFormPage";

export const metadata: Metadata = { title: "Job · Apptitude" };

export default async function EmployerJobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <JobFormPage id={id} />;
}
