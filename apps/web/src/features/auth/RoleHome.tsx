"use client";

import Link from "next/link";
import { buttonClass } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { roleLabels } from "./routes";
import { useSession } from "./session";

/** Placeholder home page. It only says who is signed in. */
export function RoleHome() {
  const { user } = useSession();
  if (!user) return null;

  return (
    <Card className="rise-in flex max-w-narrow flex-col gap-2">
      <h1 className="text-display font-semibold">Hello, {user.full_name}</h1>
      <p className="text-ink-soft">
        You’re signed in as {roleLabels[user.role].toLowerCase()} ({user.email}).
      </p>
      {user.role === "seeker" ? (
        <Link href="/seeker/profile" className={`${buttonClass("secondary")} mt-4 self-start`}>
          Edit your profile
        </Link>
      ) : null}
    </Card>
  );
}
