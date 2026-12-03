import type { Metadata } from "next";
import { parsePeriod, parseScope } from "@/features/superadmin/overview";
import { OverviewReport } from "@/features/superadmin/reports";

export const metadata: Metadata = { title: "Overview report · Apptitude" };

type Params = Promise<{ [key: string]: string | string[] | undefined }>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function OverviewReportPage({ searchParams }: { searchParams: Params }) {
  const q = await searchParams;
  return <OverviewReport period={parsePeriod(one(q.period))} scope={parseScope(one(q.scope))} />;
}
