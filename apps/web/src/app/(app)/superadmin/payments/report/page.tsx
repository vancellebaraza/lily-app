import type { Metadata } from "next";
import { parsePeriod } from "@/features/superadmin/overview";
import { parsePaymentFilter } from "@/features/superadmin/records";
import { PaymentsReport } from "@/features/superadmin/reports";

export const metadata: Metadata = { title: "Payments report · Apptitude" };

type Params = Promise<{ [key: string]: string | string[] | undefined }>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function PaymentsReportPage({ searchParams }: { searchParams: Params }) {
  const q = await searchParams;
  return <PaymentsReport period={parsePeriod(one(q.period))} status={parsePaymentFilter(one(q.status))} query={(one(q.q) ?? "").slice(0, 200)} />;
}
