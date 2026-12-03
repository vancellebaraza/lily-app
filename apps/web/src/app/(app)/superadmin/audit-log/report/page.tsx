import type { Metadata } from "next";
import { AuditReport } from "@/features/superadmin/reports";

export const metadata: Metadata = { title: "Audit log report · Apptitude" };

type Params = Promise<{ [key: string]: string | string[] | undefined }>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const day = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");

export default async function AuditReportPage({ searchParams }: { searchParams: Params }) {
  const q = await searchParams;
  return <AuditReport filters={{ action: one(q.action), actor: one(q.actor), from: day(one(q.from)), to: day(one(q.to)) }} />;
}
