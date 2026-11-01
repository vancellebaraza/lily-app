"use client";

import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ProfileEditor } from "./ProfileEditor";
import { useProfile } from "./useProfile";

export function ProfilePage() {
  const profile = useProfile();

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
