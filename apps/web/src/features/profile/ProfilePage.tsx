"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useSession } from "@/features/auth/session";
import { ProfileEditor } from "./ProfileEditor";
import { useProfile } from "./useProfile";

/** The page's shape while the profile loads: header, the profile and CV cards, then the form cards. */
function ProfileSkeleton() {
  const block = "shell-skeleton rounded-card-lg bg-hairline";
  return (
    <div role="status" aria-label="Loading your profile" className="flex flex-col gap-6">
      <span className="sr-only">Loading your profile…</span>
      <div aria-hidden="true" className="flex flex-col gap-2">
        <div className="shell-skeleton h-11 w-64 rounded-control bg-hairline" />
        <div className="shell-skeleton h-5 w-80 max-w-full rounded-control bg-hairline" />
      </div>
      <div aria-hidden="true" className="@container">
        <div className="grid gap-6 @4xl:grid-cols-[19.5rem_minmax(0,1fr)] @6xl:grid-cols-[22rem_minmax(0,1fr)]">
          <div className="flex flex-col gap-6">
            <div className={`${block} h-[30rem]`} />
            <div className={`${block} h-48`} />
          </div>
          <div className="flex flex-col gap-6">
            <div className={`${block} h-80`} />
            <div className={`${block} h-40`} />
            <div className={`${block} h-56`} />
          </div>
        </div>
      </div>
    </div>
  );
}

export function ProfilePage() {
  const profile = useProfile();
  const { user } = useSession();
  const loaded = profile.data !== undefined;

  // A link to /seeker/profile#cv scrolls to the CV card and puts focus on its heading. The card
  // appears only after the profile has loaded, so this waits for it, and waits one frame so it
  // runs after the page-change focus that PageEnter sets.
  useEffect(() => {
    if (!loaded || window.location.hash !== "#cv") return;
    const frame = window.requestAnimationFrame(() => {
      const heading = document.getElementById("cv-title");
      if (!heading) return;
      heading.scrollIntoView({ block: "start" });
      heading.setAttribute("tabindex", "-1");
      heading.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [loaded]);

  if (profile.isPending) return <ProfileSkeleton />;

  if (profile.isError) {
    return (
      <Card role="alert" className="flex max-w-narrow flex-col gap-4">
        <h1 className="text-headline font-semibold">We couldn’t load your profile</h1>
        <p className="text-ink-soft">Check your connection, then try again.</p>
        <Button onClick={() => void profile.refetch()}>Try again</Button>
        <Link href="/seeker" className="inline-flex min-h-touch items-center text-accent underline">
          Back to home
        </Link>
      </Card>
    );
  }

  return <ProfileEditor profile={profile.data} name={user?.full_name ?? ""} />;
}
