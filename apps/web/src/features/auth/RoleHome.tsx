"use client";

import { Card } from "@/components/ui/Card";
import { roleLabels } from "./routes";
import { useSession } from "./session";

/** Placeholder home for employers and admins. It only says who is signed in. The seeker has its own home. */
export function RoleHome() {
  const { user } = useSession();
  if (!user) return null;

  return (
    <Card className="flex max-w-narrow flex-col gap-2 shadow-shell-card">
      <h1 className="text-display font-semibold">Hello, {user.full_name}</h1>
      <p className="text-ink-soft">
        You’re signed in as {roleLabels[user.role].toLowerCase()} ({user.email}).
      </p>
    </Card>
  );
}
