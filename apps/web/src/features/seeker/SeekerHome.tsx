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
const card =
  "shell-rise shell-lift rounded-card-lg border border-card-edge bg-card-warm p-6 shadow-card-soft";

/** The dark navy pill used for a card's one action. Auto width, 44px or taller. */
const pill =
  "press inline-flex min-h-touch items-center justify-center self-start rounded-pill bg-hero px-6 font-semibold text-on-hero transition-colors duration-(--motion-duration) ease-press hover:bg-hero-raised";

function WelcomeCard({ user, profile }: { user: User; profile: SeekerProfile }) {
  const complete = profile.completeness >= 100;
  const name = firstNameOf(user.full_name);
  const greeting = profile.completeness > 0 ? "Welcome back," : "Welcome,";
  const stats = [
    { label: "Profile", value: `${Math.round(profile.completeness)}%` },
    { label: "CV", value: profile.cv ? "Uploaded" : "Missing" },
    { label: "Email", value: user.email_verified ? "Verified" : "Not yet" },
  ];

  /* The card reads its own width (a container query), not the window's: on a narrow card (a phone, or
     1024px with the sidebar open) the photo fills it and the text sits at the bottom; on a wide card the
     text sits at the top left, the faces on the right, and the stat strip floats at the bottom. */
  return (
    <div style={place(0)} className="shell-rise @container lg:col-span-8">
      <section
        aria-labelledby="welcome-title"
        className="rounded-welcome bg-hero text-on-hero shadow-hero relative isolate flex h-full min-h-[40rem] flex-col justify-end overflow-hidden @xl:min-h-[30rem] @xl:justify-between"
      >
        <div aria-hidden="true" className="absolute inset-0 -z-30">
          <Image
            src="/images/hero-kenya.jpg"
            alt=""
            fill
            quality={85}
            sizes="(min-width: 1024px) 60vw, 100vw"
            className="origin-right object-cover object-[97%_0%] @[26rem]:scale-[1.15] @xl:scale-100 @xl:object-[88%_20%]"
          />
        </div>
        {/* A faint darkening over the whole photo, then a gradient that is strongest where the text is:
            at the bottom on a narrow card, at the left on a wide one. No blur. */}
        <div aria-hidden="true" className="bg-hero/20 absolute inset-0 -z-20" />
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 bg-[linear-gradient(to_top,var(--color-hero)_0%,rgb(11_24_41/0.94)_38%,rgb(11_24_41/0.66)_54%,transparent_70%)] @xl:bg-[linear-gradient(to_right,rgb(11_24_41/0.95)_0%,rgb(11_24_41/0.88)_30%,rgb(11_24_41/0.5)_44%,transparent_58%)]"
        />

        <div className="flex flex-col items-start gap-4 px-6 pt-8 @xl:max-w-[24rem] @xl:px-10 @xl:pt-10">
          <h1
            id="welcome-title"
            className="font-editorial text-welcome text-on-hero @xl:text-welcome-lg font-normal [overflow-wrap:anywhere]"
          >
            <span className="block">{greeting} </span>
            <em className="block italic">{name}</em>
          </h1>
          <p className="text-lead text-on-hero-soft max-w-[28ch]">
            {complete
              ? "Your profile is complete."
              : "A complete profile helps employers find you."}
          </p>
          <Link href="/seeker/profile" className={buttonClass("primary", "", "lg")}>
            {complete ? "Edit profile" : "Complete your profile"}
          </Link>
        </div>

        <dl className="divide-on-hero/15 rounded-stat bg-hero/85 relative m-4 mt-8 grid grid-cols-3 divide-x py-4 @xl:m-7">
          {stats.map((stat) => (
            <div
              key={stat.label}
              className="flex min-w-0 flex-col-reverse items-center gap-1 px-2 text-center"
            >
              <dt className="text-on-hero-soft text-[0.75rem] font-semibold tracking-wider uppercase">
                {stat.label}
              </dt>
              <dd className="font-editorial @xl:text-stat max-w-full truncate text-[1.25rem] leading-tight">
                {stat.value}
              </dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

function CardTitle({
  id,
  tone,
  icon,
  children,
}: {
  id: string;
  tone: TileTone;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-3">
      <GlossTile tone={tone} squircle>
        {icon}
      </GlossTile>
      <h2 id={id} className="text-headline min-w-0 font-bold">
        {children}
      </h2>
    </div>
  );
}

function ProfileCard({ profile, animate }: { profile: SeekerProfile; animate: boolean }) {
  const complete = profile.completeness >= 100;
  const missing = missingItems(profile);
  const shown = missing.slice(0, 3);
  const more = missing.length - shown.length;

  return (
    <section
      aria-labelledby="profile-card-title"
      style={place(1)}
      className={`${card} flex flex-col gap-4`}
    >
      <CardTitle
        id="profile-card-title"
        tone="blue"
        icon={<UserIcon width={22} height={22} strokeWidth={2} />}
      >
        Your profile
      </CardTitle>

      <div className="@container">
        <div className="flex flex-col items-center gap-4 @[17rem]:flex-row @[17rem]:gap-5">
          <ProgressRing
            percent={profile.completeness}
            done={doneCount(profile)}
            total={PROFILE_ITEMS.length}
            animate={animate}
          />
          {complete ? (
            <p className="font-bold">Everything is in place</p>
          ) : (
            <div className="flex min-w-0 flex-col gap-2 self-stretch @[17rem]:self-auto">
              <p className="text-small font-semibold">Still to add</p>
              <ul className="text-ink-soft flex flex-col gap-1.5">
                {shown.map((item) => (
                  <li key={item.key} className="flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="border-line size-3.5 shrink-0 rounded-full border-2"
                    />
                    <span className="truncate">{item.label}</span>
                  </li>
                ))}
              </ul>
              {more > 0 ? <p className="text-small text-ink-soft">and {more} more</p> : null}
            </div>
          )}
        </div>
      </div>

      <Link href="/seeker/profile" className={pill}>
        {complete ? "Edit profile" : "Add details"}
      </Link>
    </section>
  );
}

function CvStatusCard({ profile }: { profile: SeekerProfile }) {
  return (
    <section
      aria-labelledby="cv-card-title"
      style={place(2)}
      className={`${card} flex flex-col gap-3`}
    >
      <CardTitle
        id="cv-card-title"
        tone="teal"
        icon={<FileIcon width={22} height={22} strokeWidth={2} />}
      >
        Your CV
      </CardTitle>
      <p className="text-ink-soft">
        {profile.cv ? `Uploaded, ${formatSize(profile.cv.size)}` : "No CV yet"}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/seeker/profile#cv" className={pill}>
          {profile.cv ? "View" : "Add your CV"}
        </Link>
        {profile.cv ? (
          <Link href="/seeker/profile#cv" className={buttonClass("quiet")}>
            Replace
          </Link>
        ) : null}
        <Link href="/seeker/cv-helper" className={buttonClass("quiet")}>
          CV helper
        </Link>
      </div>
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
    <section
      aria-labelledby={id}
      style={place(i)}
      className={`${card} flex flex-col gap-4 lg:col-span-4`}
    >
      <div className="flex items-center justify-between gap-3">
        <GlossTile tone={tone} squircle>
          {icon}
        </GlossTile>
        <span className="rounded-pill bg-accent-tint text-small text-accent-strong px-3 py-1 font-semibold">
          Soon
        </span>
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
  const block = "shell-skeleton rounded-card-lg bg-hairline";
  return (
    <div role="status" aria-label="Loading your home" className="grid gap-6 lg:grid-cols-12">
      <span className="sr-only">Loading your home…</span>
      <div
        aria-hidden="true"
        className="shell-skeleton rounded-welcome bg-hairline min-h-[44rem] sm:min-h-[30rem] lg:col-span-8"
      />
      <div aria-hidden="true" className="flex flex-col gap-6 lg:col-span-4">
        <div className={`${block} h-72`} />
        <div className={`${block} h-44`} />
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
      <Card role="alert" className="max-w-narrow flex flex-col gap-4">
        <h1 className="text-headline font-semibold">We couldn’t load your home</h1>
        <p className="text-ink-soft">Check your connection, then try again.</p>
        <Button onClick={() => void profile.refetch()}>Retry</Button>
      </Card>
    );
  }

  const data = profile.data;
  return (
    <div className={`${intro ? "shell-intro " : ""}grid gap-6 lg:grid-cols-12`}>
      <WelcomeCard user={user} profile={data} />
      <div className="flex flex-col gap-6 lg:col-span-4">
        <ProfileCard profile={data} animate={intro} />
        <CvStatusCard profile={data} />
      </div>
      <SoonCard
        i={3}
        tone="amber"
        icon={<BriefcaseIcon width={22} height={22} strokeWidth={2} />}
        title="Jobs for you"
        text="Open jobs will show here once employers post them."
      />
      <SoonCard
        i={4}
        tone="green"
        icon={<ClipboardIcon width={22} height={22} strokeWidth={2} />}
        title="Applications"
        text="The jobs you apply for will show here."
      />
      <SoonCard
        i={5}
        tone="violet"
        icon={<CapIcon width={22} height={22} strokeWidth={2} />}
        title="Short courses"
        text="Short courses are coming soon."
      />
    </div>
  );
}
