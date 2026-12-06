import type { Metadata } from "next";
import { EmployerHome } from "@/features/employer/EmployerHome";

export const metadata: Metadata = { title: "Home · Apptitude" };

export default function EmployerHomePage() {
  return <EmployerHome />;
}
