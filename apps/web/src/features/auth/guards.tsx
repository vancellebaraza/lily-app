"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AppLayout } from "@/components/layout/AppLayout";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { VerifyNotice } from "@/features/account/VerifyNotice";
import { useToast } from "@/components/ui/Toast";
import type { Role } from "@/lib/api";
import { homeFor, LOGIN_PATH, PENDING_PATH, roleLabels } from "./routes";
import { useSession } from "./session";

function Redirect({ to }: { to: string }) {
  const router = useRouter();
  useEffect(() => {
    router.replace(to);
  }, [router, to]);
  return <Waiting />;
}

function Waiting() {
  return (
    <p role="status" className="p-8 text-center text-ink-soft">
      Loading…
    </p>
  );
}

function CannotReach({ onRetry }: { onRetry: () => void }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-narrow flex-col justify-center gap-4 px-4">
      <Card role="alert" className="flex flex-col gap-4">
        <h1 className="text-headline font-semibold">We can’t reach Lily</h1>
        <p className="text-ink-soft">Check your connection, then try again.</p>
        <Button onClick={onRetry}>Try again</Button>
      </Card>
    </main>
  );
}

/** For login and signup: someone already signed in is sent to their own home. */
export function GuestOnly({ children }: { children: React.ReactNode }) {
  const { loading, failed, user, retry } = useSession();
  if (loading) return <Waiting />;
  if (failed) return <CannotReach onRetry={retry} />;
  if (user) return <Redirect to={homeFor(user)} />;
  return <>{children}</>;
}

/** For everything signed in: shows the header, or sends the person to log in. */
export function SignedInShell({ children }: { children: React.ReactNode }) {
  const { loading, failed, user, retry, logout } = useSession();
  const toast = useToast();
  const [loggingOut, setLoggingOut] = useState(false);

  if (loading) return <Waiting />;
  if (failed) return <CannotReach onRetry={retry} />;
  if (!user) return <Redirect to={LOGIN_PATH} />;

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await logout();
    } catch {
      toast.show("We couldn’t log you out. Please try again.", "error");
      setLoggingOut(false);
    }
  }

  return (
    <AppLayout
      userName={user.full_name}
      roleLabel={roleLabels[user.role]}
      onLogout={handleLogout}
      loggingOut={loggingOut}
      notice={user.email_verified ? null : <VerifyNotice email={user.email} />}
    >
      {children}
    </AppLayout>
  );
}

/**
 * Lets one role through. Anyone else goes to their own home.
 * Employers only get the employer area once approved.
 */
export function RoleGate({ role, children }: { role: Role; children: React.ReactNode }) {
  const { user } = useSession();
  if (!user) return <Waiting />;
  if (user.role !== role) return <Redirect to={homeFor(user)} />;
  if (role === "employer" && user.approval_status !== "approved") return <Redirect to={PENDING_PATH} />;
  return <>{children}</>;
}

/** The pending screen is only for employers who are not approved yet. */
export function PendingGate({ children }: { children: React.ReactNode }) {
  const { user } = useSession();
  if (!user) return <Waiting />;
  if (user.role !== "employer" || user.approval_status === "approved") {
    return <Redirect to={homeFor(user)} />;
  }
  return <>{children}</>;
}
