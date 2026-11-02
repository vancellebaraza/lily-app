import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { FeatureChips, PitchHeadline, pitchSentence } from "@/components/layout/Pitch";
import { Wordmark } from "@/components/layout/Wordmark";
import { buttonClass } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { FileIcon, PlusIcon, SearchIcon, UnlockIcon, UserIcon, UsersIcon } from "@/components/ui/icons";
import { LandingHeader } from "@/features/landing/LandingHeader";

export const metadata: Metadata = {
  title: "Lily · Find work. Find people to hire.",
  description: "Lily connects job seekers and employers across Kenya, with short courses to build skills.",
};

const steps = [
  {
    id: "seekers",
    title: "For job seekers",
    items: [
      { Icon: UserIcon, name: "Build a profile", text: "Add your skills, your work history and where you studied." },
      { Icon: FileIcon, name: "Upload your CV", text: "Add a PDF or Word file so employers can see the full picture." },
      { Icon: UsersIcon, name: "Get found", text: "Employers search by skills and place, and your profile comes up." },
    ],
  },
  {
    id: "employers",
    title: "For employers",
    items: [
      { Icon: PlusIcon, name: "Post jobs", text: "Describe the role and what the person needs to bring." },
      { Icon: SearchIcon, name: "Search matches", text: "Look for people by skills, place and when they can start." },
      { Icon: UnlockIcon, name: "Unlock contacts", text: "Unlock the contact details of the people you want to hire." },
    ],
  },
] as const;

export default function Landing() {
  return (
    <>
      <LandingHeader />

      <main id="main">
        {/* Hero: the same photo, scrim and headline as the login page. */}
        <section aria-label="Welcome" className="relative isolate overflow-x-clip bg-canvas">
          <Image
            src="/images/auth-background.jpg"
            alt=""
            fill
            priority
            sizes="100vw"
            className="-z-20 object-cover object-[30%_center]"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 -z-10 bg-scrim lg:bg-transparent lg:bg-[linear-gradient(to_right,var(--color-scrim)_0%,var(--color-scrim)_50%,transparent_78%)]"
          />
          <div className="mx-auto flex min-h-[min(100dvh,52rem)] w-full max-w-wide flex-col justify-center gap-8 pt-24 pr-[max(1rem,env(safe-area-inset-right))] pb-12 pl-[max(1rem,env(safe-area-inset-left))] lg:px-10 lg:pt-28">
            <div className="flex max-w-xl flex-col gap-5">
              <PitchHeadline />
              <p className="max-w-[34ch] text-lead text-ink-soft">{pitchSentence}</p>
              <div className="flex flex-col gap-3 pt-2 sm:flex-row">
                <Link href="/signup?role=seeker" className={buttonClass("primary", "", "lg")}>
                  Find a job
                </Link>
                <Link href="/signup?role=employer" className={buttonClass("secondary", "", "lg")}>
                  Hire talent
                </Link>
              </div>
            </div>
            <FeatureChips className="hidden lg:flex" />
          </div>
        </section>

        <section id="how-it-works" aria-labelledby="how-title" className="mx-auto w-full max-w-wide scroll-mt-4 px-4 py-16 lg:px-10">
          <h2 id="how-title" className="text-display font-bold">
            How it works
          </h2>
          <div className="mt-8 flex flex-col gap-6">
            {steps.map((row) => (
              <Card key={row.id} aria-labelledby={`how-${row.id}`} className="flex flex-col gap-6" role="group">
                <h3 id={`how-${row.id}`} className="text-headline font-bold">
                  {row.title}
                </h3>
                <ol className="grid gap-6 md:grid-cols-3">
                  {row.items.map(({ Icon, name, text }) => (
                    <li key={name} className="flex min-w-0 gap-4">
                      <span className="flex size-11 shrink-0 items-center justify-center rounded-pill bg-accent-tint text-accent-strong">
                        <Icon />
                      </span>
                      <div className="flex min-w-0 flex-col gap-1">
                        <p className="font-semibold">{name}</p>
                        <p className="text-small text-ink-soft">{text}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              </Card>
            ))}
          </div>
        </section>

        <section id="courses" aria-labelledby="courses-title" className="mx-auto w-full max-w-wide scroll-mt-4 px-4 pb-16 lg:px-10">
          <div className="flex flex-col gap-2 rounded-card bg-accent-tint p-6 sm:p-8">
            <h2 id="courses-title" className="text-headline font-bold">
              Short courses to build skills
            </h2>
            <p className="text-ink-soft">Learn something new while you look for work. Details are coming soon.</p>
          </div>
        </section>
      </main>

      <footer className="border-t border-hairline bg-surface pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto flex w-full max-w-wide flex-col gap-4 px-4 py-8 sm:flex-row sm:items-center sm:justify-between lg:px-10">
          <div className="flex flex-col">
            <Wordmark />
            <p className="text-small text-ink-soft">Work · Learn · Grow</p>
          </div>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-2">
            {[
              { href: "#how-it-works", label: "How it works" },
              { href: "#courses", label: "Short courses" },
              { href: "/login", label: "Log in" },
              { href: "/signup", label: "Sign up" },
            ].map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="inline-flex min-h-touch items-center px-2 text-small font-medium text-accent-strong underline"
              >
                {link.label}
              </Link>
            ))}
          </nav>
        </div>
      </footer>
    </>
  );
}
