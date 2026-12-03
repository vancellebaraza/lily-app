import type { Metadata } from "next";
import { ApplicantsPage } from "@/features/applicants/ApplicantsPage";

export const metadata: Metadata = { title: "Applicants · Apptitude" };

export default async function EmployerApplicantsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ApplicantsPage id={id} />;
}
