"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AppLayout } from "@/components/layout/AppLayout";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { VerifyNotice } from "@/features/account/VerifyNotice";
import { useAccountPhoto } from "@/features/profile/useProfile";
import { SeekerAnnouncementsPanel } from "@/features/announcements/SeekerAnnouncements";
import { useUnreadAnnouncements } from "@/features/announcements/useAnnouncements";
import { useToast } from "@/components/ui/Toast";
import { InstallPrompt } from "@/features/pwa/InstallPrompt";
import type { Role } from "@/lib/api";
import { employerRedirect, homeFor, LOGIN_PATH } from "./routes";
import { useSession } from "./session";

function Redirect({ to, embedded = false }: { to: string; embedded?: boolean }) {
  const router = useRouter();
  useEffect(() => {
    router.replace(to);
  }, [router, to]);
  return embedded ? <WaitingCard /> : <Waiting />;
}

function WaitingCard() {
  return (
    // Read out but not drawn: a visible line here would jump when the form takes its place (layout shift).
    <p role="status" className="sr-only">
      Loading…
    </p>
  );
}

function Waiting() {
  return (
    <p role="status" className="p-8 text-center text-ink-soft">
      Loading…
    </p>
  );
}

function CannotReach({ onRetry, embedded = false }: { onRetry: () => void; embedded?: boolean }) {
  const card = (
    <Card role="alert" className="flex flex-col gap-4">
      <h2 className="text-headline font-semibold">We can’t reach Apptitude</h2>
      <p className="text-ink-soft">Check your connection, then try again.</p>
      <Button onClick={onRetry}>Try again</Button>
    </Card>
  );
  if (embedded) return card;
  return <main className="mx-auto flex min-h-dvh max-w-narrow flex-col justify-center gap-4 px-4">{card}</main>;
}

/**
 * For login and signup: someone already signed in is sent to their own home.
 * `embedded` is for a page that already has its own frame (the auth screen): the waiting and
 * error states then sit inside a card instead of taking over the whole page.
 */
export function GuestOnly({ children, embedded = false }: { children: React.ReactNode; embedded?: boolean }) {
  const { loading, failed, user, retry } = useSession();
  if (loading) {
    return embedded ? <WaitingCard /> : <Waiting />;
  }
  if (failed) return <CannotReach onRetry={retry} embedded={embedded} />;
  if (user) return <Redirect to={homeFor(user)} embedded={embedded} />;
  return <>{children}</>;
}

/** For everything signed in: shows the header, or sends the person to log in. */
export function SignedInShell({ children }: { children: React.ReactNode }) {
  const { loading, failed, user, retry, logout } = useSession();
  const toast = useToast();
  const [loggingOut, setLoggingOut] = useState(false);
  const photoUrl = useAccountPhoto(loading || failed ? null : (user?.role ?? null));
  const unreadNotices = useUnreadAnnouncements(loading || failed ? null : (user?.role ?? null));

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
    <>
      <AppLayout
        user={user}
        onLogout={handleLogout}
        loggingOut={loggingOut}
        photoUrl={user.role === "seeker" ? photoUrl : null}
        unreadNotifications={user.role === "seeker" ? unreadNotices : 0}
        notificationsPanel={user.role === "seeker" ? <SeekerAnnouncementsPanel /> : undefined}
        notice={user.email_verified ? null : <VerifyNotice email={user.email} />}
      >
        {children}
      </AppLayout>
      {/* Job seekers and employers only: the staff consoles are not offered as an app. */}
      {user.role === "seeker" || user.role === "employer" ? <InstallPrompt /> : null}
    </>
  );
}

/**
 * Lets one role through. Anyone else goes to their own home.
 * Employers get the employer area once approved. Until then (pending) they may open only their
 * company profile; a rejected employer stays on the waiting screen.
 */
export function RoleGate({ role, children }: { role: Role; children: React.ReactNode }) {
  const { user } = useSession();
  const pathname = usePathname();
  if (!user) return <Waiting />;
  if (user.role !== role) return <Redirect to={homeFor(user)} />;
  if (role === "employer") {
    const to = employerRedirect(user, pathname);
    if (to) return <Redirect to={to} />;
  }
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
