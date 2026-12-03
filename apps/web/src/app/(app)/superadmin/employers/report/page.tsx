import type { Metadata } from "next";
import { parseEmployerTab } from "@/features/superadmin/records";
import { EmployersReport } from "@/features/superadmin/reports";

export const metadata: Metadata = { title: "Employers report · Apptitude" };

type Params = Promise<{ [key: string]: string | string[] | undefined }>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function EmployersReportPage({ searchParams }: { searchParams: Params }) {
  const q = await searchParams;
  return <EmployersReport tab={parseEmployerTab(one(q.tab))} query={(one(q.q) ?? "").slice(0, 200)} />;
}
