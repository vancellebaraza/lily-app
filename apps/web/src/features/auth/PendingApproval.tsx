"use client";

import Link from "next/link";
import { useEffect } from "react";
import { buttonClass } from "@/components/ui/Button";
import { GlossTile } from "@/components/ui/GlossTile";
import { AlertIcon, ClockIcon } from "@/components/ui/icons";
import { COMPANY_PATH } from "./routes";
import { useSession } from "./session";

/**
 * The waiting screen for an employer who is not approved yet. A calm centred card: a glossy amber
 * clock while pending (with a way to fill in the company profile meanwhile), a red-tinted tile when
 * rejected (no action).
 */
export function PendingApproval() {
  const { user, refresh } = useSession();
  const rejected = user?.approval_status === "rejected";

  // An admin may decide while this tab sits open. Ask again when the person comes back to it, so an
  // approval (or a rejection) shows without a reload.
  useEffect(() => {
    const ask = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", ask);
    window.addEventListener("focus", ask);
    return () => {
      document.removeEventListener("visibilitychange", ask);
      window.removeEventListener("focus", ask);
    };
  }, [refresh]);

  return (
    <section className="mx-auto flex max-w-narrow flex-col items-center gap-4 rounded-card-lg border border-card-edge bg-card-warm p-8 text-center shadow-card-soft">
      <GlossTile tone={rejected ? "red" : "amber"} squircle className="size-16">
        {rejected ? <AlertIcon width={28} height={28} strokeWidth={2} /> : <ClockIcon width={28} height={28} strokeWidth={2} />}
      </GlossTile>
      <h1 className="text-headline font-semibold">
        {rejected ? "Your account was not approved" : "We’re checking your account"}
      </h1>
      <p className="text-ink-soft">
        {rejected
          ? "We couldn’t approve this employer account. Please contact Apptitude support if you think this is a mistake."
          : "A Apptitude admin looks at every new employer. You’ll be able to post jobs as soon as you’re approved."}
      </p>
      {rejected ? null : (
        <Link href={COMPANY_PATH} className={buttonClass("secondary", "mt-2 rounded-pill")}>
          Complete your company profile
        </Link>
      )}
    </section>
  );
}
