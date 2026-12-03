import type { Metadata } from "next";
import { CompanyPage } from "@/features/employer/CompanyPage";

export const metadata: Metadata = { title: "Company profile · Apptitude" };

export default function EmployerCompanyPage() {
  return <CompanyPage />;
}
