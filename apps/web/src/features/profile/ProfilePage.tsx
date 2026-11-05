"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ProfileEditor } from "./ProfileEditor";
import { useProfile } from "./useProfile";

export function ProfilePage() {
  const profile = useProfile();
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

  if (profile.isPending) {
    return (
      <p role="status" className="py-8 text-center text-ink-soft">
        Loading your profile…
      </p>
    );
  }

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

  return <ProfileEditor profile={profile.data} />;
}
