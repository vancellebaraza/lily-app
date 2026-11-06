"use client";

import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { CompanyEditor } from "./CompanyEditor";
import { useCompany } from "./useCompany";

/** The same shapes as the loaded page, so nothing jumps when the data arrives. */
function CompanySkeleton() {
  const block = "shell-skeleton rounded-card-lg bg-hairline";
  return (
    <div role="status" aria-label="Loading your company profile" className="flex max-w-3xl flex-col gap-6">
      <span className="sr-only">Loading your company profile…</span>
      <div aria-hidden="true" className="flex flex-col gap-2">
        <div className="shell-skeleton h-9 w-56 rounded-control bg-hairline" />
        <div className="shell-skeleton h-6 w-80 max-w-full rounded-control bg-hairline" />
      </div>
      <div aria-hidden="true" className={`${block} h-44`} />
      <div aria-hidden="true" className={`${block} h-96`} />
      <div aria-hidden="true" className={`${block} h-80`} />
    </div>
  );
}

export function CompanyPage() {
  const company = useCompany();

  if (company.isPending) return <CompanySkeleton />;

  if (company.isError) {
    return (
      <Card role="alert" className="flex max-w-narrow flex-col gap-4">
        <h1 className="text-headline font-semibold">We couldn’t load your company profile</h1>
        <p className="text-ink-soft">Check your connection, then try again.</p>
        <Button onClick={() => void company.refetch()}>Try again</Button>
        <Link href="/employer" className="inline-flex min-h-touch items-center text-accent underline">
          Back to home
        </Link>
      </Card>
    );
  }

  return <CompanyEditor company={company.data} />;
}
