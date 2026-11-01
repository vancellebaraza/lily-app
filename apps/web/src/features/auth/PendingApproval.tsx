"use client";

import { Card } from "@/components/ui/Card";
import { useSession } from "./session";

export function PendingApproval() {
  const { user } = useSession();
  const rejected = user?.approval_status === "rejected";

  return (
    <Card className="rise-in mx-auto flex max-w-narrow flex-col gap-3">
      <h1 className="text-headline font-semibold">
        {rejected ? "Your account was not approved" : "We’re checking your account"}
      </h1>
      <p className="text-ink-soft">
        {rejected
          ? "We couldn’t approve this employer account. Please contact Lily support if you think this is a mistake."
          : "A Lily admin looks at every new employer. You’ll be able to post jobs as soon as you’re approved."}
      </p>
    </Card>
  );
}
