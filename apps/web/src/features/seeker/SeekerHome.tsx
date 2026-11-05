"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { firstNameOf } from "@/components/shell/initials";
import { Button, buttonClass } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { GlossTile, type TileTone } from "@/components/ui/GlossTile";
import { BriefcaseIcon, CapIcon, ClipboardIcon, FileIcon, UserIcon } from "@/components/ui/icons";
import { useSession } from "@/features/auth/session";
import { formatSize } from "@/features/profile/cv";
import { useProfile } from "@/features/profile/useProfile";
import type { SeekerProfile, User } from "@/lib/api/types";
import { doneCount, missingItems, PROFILE_ITEMS } from "./missing";
import { ProgressRing } from "./ProgressRing";

/** The cards rise once per page load, not every time someone comes back to Home. */
let introPlayed = false;

const place = (i: number) => ({ "--i": i }) as React.CSSProperties;
const card = "shell-rise shell-lift rounded-card bg-surface p-5 shadow-shell-card sm:p-6";

function WelcomeCard({ user, profile }: { user: User; profile: SeekerProfile }) {
  const complete = profile.completeness >= 100;
  const name = firstNameOf(user.full_name);
  const greeting = profile.completeness > 0 ? "Welcome back," : "Welcome,";
  const stats = [
    { label: "Profile", value: `${Math.round(profile.completeness)}%` },
    { label: "CV", value: profile.cv ? "Uploaded" : "Missing" },
    { label: "Email", value: user.email_verified ? "Verified" : "Not yet" },
  ];

  return (
    <section
      aria-labelledby="welcome-title"
      style={place(0)}
      className="welcome-card shell-rise relative isolate flex min-h-[34rem] flex-col justify-end overflow-hidden rounded-shell bg-hero text-on-hero shadow-hero lg:col-span-8"
    >
      {/* The photo fills the card where the card is narrow and tall (phones, and 1024 to 1439px where the
          card shares the row with the profile cards). Where the card is wide (640 to 1023px, and 1440px
          up) it is the right side of the card and fades into the navy on its left (app-shell.css).
          No blur, nothing laid over the faces. */}
      <div aria-hidden="true" className="welcome-photo absolute inset-0 -z-20">
        <Image
          src="/images/hero-kenya.jpg"
          alt=""
          fill
          quality={85}
          sizes="(min-width: 1440px) 28vw, (min-width: 1024px) 40vw, (min-width: 640px) 58vw, 100vw"
          className="object-cover object-[80%_20%]"
        />
      </div>
      <div
        aria-hidden="true"
        className="welcome-shade absolute inset-0 -z-10 bg-[linear-gradient(to_top,var(--color-hero)_0%,var(--color-hero)_30%,rgb(11_24_41/0.9)_48%,rgb(11_24_41/0.62)_62%,transparent_78%)]"
      />

      <div className="welcome-text flex flex-col items-start gap-4 px-5 pt-8 sm:px-8 lg:px-10">
        <h1 id="welcome-title" className="welcome-title font-editorial text-welcome font-normal text-on-hero [overflow-wrap:anywhere]">
          <span className="block">{greeting} </span>
          <em className="block italic">{name}</em>
        </h1>
        <p className="max-w-[32ch] text-lead text-on-hero-soft">
          {complete ? "Your profile is complete." : "A complete profile helps employers find you."}
        </p>
        <Link href="/seeker/profile" className={buttonClass("primary", "", "lg")}>
          {complete ? "Edit profile" : "Complete your profile"}
        </Link>
      </div>

      <dl className="welcome-strip relative mt-8 grid grid-cols-3 divide-x divide-on-hero/15 bg-hero-raised">
        {stats.map((stat) => (
          <div key={stat.label} className="min-w-0 px-3 py-3 sm:px-6 sm:py-4">
            <dt className="text-[0.75rem] font-semibold tracking-wider text-on-hero-soft uppercase">{stat.label}</dt>
            <dd className="truncate font-bold">{stat.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function ProfileCard({ profile, animate }: { profile: SeekerProfile; animate: boolean }) {
  const complete = profile.completeness >= 100;
  const missing = missingItems(profile);
  const shown = missing.slice(0, 3);
  const more = missing.length - shown.length;

  return (
    <section aria-labelledby="profile-card-title" style={place(1)} className={`${card} flex flex-col gap-5`}>
      <div className="flex items-center gap-3">
        <GlossTile tone="blue" className="size-11">
          <UserIcon />
        </GlossTile>
        <h2 id="profile-card-title" className="text-headline font-bold">
          Your profile
        </h2>
      </div>

      <div className="flex flex-col items-center gap-2">
        <ProgressRing percent={profile.completeness} animate={animate} />
        <p className="text-small text-ink-soft">
          {doneCount(profile)} of {PROFILE_ITEMS.length} done
        </p>
      </div>

      {complete ? (
        <>
          <p className="text-center font-bold">Everything is in place</p>
          <Link href="/seeker/profile" className={buttonClass("quiet", "w-full")}>
            Edit profile
          </Link>
        </>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            <p className="text-small font-semibold">Still to add</p>
            <ul className="flex flex-col gap-1 text-ink-soft">
              {shown.map((item) => (
                <li key={item.key} className="flex items-center gap-2">
                  <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-line" />
                  {item.label}
                </li>
              ))}
            </ul>
            {more > 0 ? <p className="text-small text-ink-soft">and {more} more</p> : null}
          </div>
          <Link href="/seeker/profile" className={buttonClass("primary", "w-full")}>
            Add details
          </Link>
        </>
      )}
    </section>
  );
}

function CvStatusCard({ profile }: { profile: SeekerProfile }) {
  return (
    <section aria-labelledby="cv-card-title" style={place(2)} className={`${card} flex flex-col gap-4`}>
      <div className="flex items-center gap-3">
        <GlossTile tone="teal" className="size-11">
          <FileIcon />
        </GlossTile>
        <div className="min-w-0">
          <h2 id="cv-card-title" className="text-headline font-bold">
            Your CV
          </h2>
          <p className="text-ink-soft">{profile.cv ? `Uploaded, ${formatSize(profile.cv.size)}` : "No CV yet"}</p>
        </div>
      </div>
      <Link href="/seeker/profile#cv" className={buttonClass("quiet", "w-full")}>
        {profile.cv ? "Manage CV" : "Add your CV"}
      </Link>
    </section>
  );
}

function SoonCard({
  i,
  tone,
  icon,
  title,
  text,
}: {
  i: number;
  tone: TileTone;
  icon: React.ReactNode;
  title: string;
  text: string;
}) {
  const id = `soon-${i}`;
  return (
    <section aria-labelledby={id} style={place(i)} className={`${card} flex flex-col gap-4 lg:col-span-4`}>
      <div className="flex items-center justify-between gap-3">
        <GlossTile tone={tone} className="size-11">
          {icon}
        </GlossTile>
        <span className="rounded-pill bg-accent-tint px-3 py-1 text-small font-semibold text-accent-strong">Soon</span>
      </div>
      <div className="flex flex-col gap-1">
        <h2 id={id} className="text-headline font-bold">
          {title}
        </h2>
        <p className="text-ink-soft">{text}</p>
      </div>
    </section>
  );
}

function HomeSkeleton() {
  const block = "shell-skeleton rounded-card bg-hairline";
  return (
    <div role="status" aria-label="Loading your home" className="grid gap-5 lg:grid-cols-12">
      <span className="sr-only">Loading your home…</span>
      <div aria-hidden="true" className="shell-skeleton min-h-[34rem] rounded-shell bg-hairline sm:min-h-[28rem] lg:col-span-8 lg:min-h-[32rem]" />
      <div aria-hidden="true" className="flex flex-col gap-5 lg:col-span-4">
        <div className={`${block} h-80`} />
        <div className={`${block} h-36`} />
      </div>
      {[0, 1, 2].map((n) => (
        <div key={n} aria-hidden="true" className={`${block} h-40 lg:col-span-4`} />
      ))}
    </div>
  );
}

/** The seeker's home: welcome card with three numbers, the profile ring, the CV, and three cards that are coming. */
export function SeekerHome() {
  const { user } = useSession();
  const profile = useProfile();
  // Decided once, when the cards first appear: later visits to Home do not replay the rise.
  const [intro] = useState(() => !introPlayed);
  const ready = Boolean(user) && profile.isSuccess;
  useEffect(() => {
    if (ready) introPlayed = true;
  }, [ready]);

  if (!user) return null;
  if (profile.isPending) return <HomeSkeleton />;
  if (profile.isError) {
    return (
      <Card role="alert" className="flex max-w-narrow flex-col gap-4">
        <h1 className="text-headline font-semibold">We couldn’t load your home</h1>
        <p className="text-ink-soft">Check your connection, then try again.</p>
        <Button onClick={() => void profile.refetch()}>Retry</Button>
      </Card>
    );
  }

  const data = profile.data;
  return (
    <div className={`${intro ? "shell-intro " : ""}grid gap-5 lg:grid-cols-12`}>
      <WelcomeCard user={user} profile={data} />
      <div className="flex flex-col gap-5 lg:col-span-4">
        <ProfileCard profile={data} animate={intro} />
        <CvStatusCard profile={data} />
      </div>
      <SoonCard i={3} tone="blue" icon={<BriefcaseIcon />} title="Jobs for you" text="Open jobs will show here once employers post them." />
      <SoonCard i={4} tone="amber" icon={<ClipboardIcon />} title="Applications" text="The jobs you apply for will show here." />
      <SoonCard i={5} tone="green" icon={<CapIcon />} title="Short courses" text="Short courses are coming soon." />
    </div>
  );
}
