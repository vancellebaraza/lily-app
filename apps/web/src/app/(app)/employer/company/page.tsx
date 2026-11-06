import type { Metadata } from "next";
import { CompanyPage } from "@/features/employer/CompanyPage";

export const metadata: Metadata = { title: "Company profile · Lily" };

export default function EmployerCompanyPage() {
  return <CompanyPage />;
}
