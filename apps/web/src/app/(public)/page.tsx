import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { pitchSentence } from "@/components/layout/Pitch";
import { Wordmark } from "@/components/layout/Wordmark";
import { ArrowRightIcon, BriefcaseIcon, CapIcon, UsersIcon } from "@/components/ui/icons";
import { heroFrame } from "@/features/landing/frame";
import { LandingHeader } from "@/features/landing/LandingHeader";
import { RevealOnScroll } from "@/features/landing/RevealOnScroll";
import "@/features/landing/landing.css";

export const metadata: Metadata = {
  title: "Lily · Find work. Find people to hire.",
  description: "Lily connects job seekers and employers across Kenya, with short courses to build skills.",
};

const frame = "mx-auto w-full max-w-wide px-4 sm:px-8 lg:px-10";
const eyebrow = "text-small font-semibold tracking-[0.14em] text-accent-on-cream uppercase";

/** Sets the start delay (ms) of a hero piece, or the position of a card in its row. */
const delay = (ms: number) => ({ "--d": ms }) as React.CSSProperties;
const place = (i: number) => ({ "--i": i }) as React.CSSProperties;

const tile = "relative flex size-13 items-center justify-center rounded-tile text-on-hero shadow-tile";
/* A soft highlight across the top half of each tile is what makes it look glossy. */
const gloss =
  "after:pointer-events-none after:absolute after:inset-x-1 after:top-px after:h-1/2 after:rounded-t-[0.9rem] after:bg-linear-to-b after:from-white/45 after:to-transparent after:content-['']";

const cards = [
  {
    Icon: UsersIcon,
    tone: "bg-linear-to-br from-tile-blue-from to-tile-blue-to",
    title: "Get found",
    who: "For job seekers",
    text: "Build a profile and upload your CV. Employers search by skills and place, and your name comes up.",
  },
  {
    Icon: BriefcaseIcon,
    tone: "bg-linear-to-br from-tile-amber-from to-tile-amber-to",
    title: "Find the right people",
    who: "For employers",
    text: "Post jobs and search by skills and place. Unlock the contact details of the people you want to hire.",
  },
  {
    Icon: CapIcon,
    tone: "bg-linear-to-br from-tile-green-from to-tile-green-to",
    title: "Build skills",
    who: "Short courses",
    text: "Short courses to learn something new at your own pace. They are coming soon.",
  },
] as const;

const steps = [
  {
    id: "for-job-seekers",
    title: "For job seekers",
    items: [
      { name: "Build a profile", text: "Add your skills, your work history and where you studied." },
      { name: "Upload your CV", text: "Add a PDF or Word file so employers can see the full picture." },
      { name: "Get found", text: "Employers search by skills and place, and your profile comes up." },
    ],
  },
  {
    id: "for-employers",
    title: "For employers",
    items: [
      { name: "Post jobs", text: "Describe the role and what the person needs to bring." },
      { name: "Search matches", text: "Look for people by skills, place and when they can start." },
      { name: "Unlock contacts", text: "Unlock the contact details of the people you want to hire." },
    ],
  },
] as const;

const footerColumns = [
  {
    title: "Explore",
    links: [
      { href: "#what-it-is-for", label: "What Lily is for" },
      { href: "#how-it-works", label: "How it works" },
      { href: "#courses", label: "Short courses" },
    ],
  },
  {
    title: "Join in",
    links: [
      { href: "/login", label: "Log in" },
      { href: "/signup?role=seeker", label: "Sign up as a job seeker" },
      { href: "/signup?role=employer", label: "Sign up as an employer" },
    ],
  },
  {
    title: "Good to know",
    links: [
      { href: "#for-job-seekers", label: "For job seekers" },
      { href: "#for-employers", label: "For employers" },
      { href: "/forgot-password", label: "Forgot your password?" },
    ],
  },
] as const;

export default function Landing() {
  return (
    <div className="min-h-dvh overflow-x-clip bg-cream">
      <LandingHeader />
      <RevealOnScroll />

      <main id="main">
        {/* Hero: a rounded card inset from the screen edges. The photo fills it; its dark left side carries the text. */}
        <div className={heroFrame}>
          <section
            aria-label="Welcome"
            className="relative isolate flex min-h-[min(max(44rem,200vw),56rem)] flex-col justify-end overflow-hidden rounded-hero bg-hero shadow-hero sm:min-h-[46rem] xl:min-h-[max(40rem,calc(100svh-2rem))] xl:justify-center"
          >
            <Image
              src="/images/hero-kenya.jpg"
              alt=""
              fill
              priority
              quality={90}
              sizes="(min-width: 1632px) 1600px, 100vw"
              className="hero-photo -z-20 object-cover object-[80%_center] max-xl:h-[76%]! sm:object-right"
            />
            {/* Phone and tablet: the photo fills the top 76% and a strong gradient rises from the
                bottom, solid where the photo ends, so the text sits on navy and the faces stay clear.
                A short gradient from the top keeps the wordmark readable on the sky. Wide screens:
                the photo fills the card and a soft gradient comes from the left. */}
            <div
              aria-hidden="true"
              className="absolute inset-0 -z-10 bg-[linear-gradient(to_top,var(--color-hero)_0%,var(--color-hero)_28%,rgb(11_24_41/0.88)_42%,rgb(11_24_41/0.72)_52%,rgb(11_24_41/0.3)_60%,transparent_68%),linear-gradient(to_bottom,rgb(11_24_41/0.7)_0%,transparent_20%)] xl:bg-[linear-gradient(to_right,rgb(11_24_41/0.9)_0%,rgb(11_24_41/0.66)_28%,transparent_54%)]"
            />

            <div className="flex w-full max-w-[40rem] flex-col items-start gap-5 px-4 pt-28 pb-8 sm:px-8 sm:pb-12 xl:px-14 xl:pt-32 xl:pb-16">
              <p
                className="hero-enter inline-flex items-center gap-2 rounded-pill bg-hero-raised px-3 py-1.5 text-[0.8125rem] font-medium text-on-hero sm:px-3.5 sm:py-2 sm:text-small"
                style={delay(60)}
              >
                <span aria-hidden="true" className="size-2 rounded-pill bg-hero-accent" />
                Jobs and short courses across Kenya
              </p>

              <h1 className="font-editorial text-landing-hero font-normal text-on-hero">
                <span className="hero-enter block" style={delay(120)}>
                  Find jobs.
                </span>
                <span className="hero-enter block text-hero-accent italic" style={delay(190)}>
                  Build skills.
                </span>
                <span className="hero-enter block" style={delay(260)}>
                  Grow your career.
                </span>
              </h1>

              <p className="hero-enter max-w-[34ch] text-lead text-on-hero-soft" style={delay(330)}>
                {pitchSentence}
              </p>

              <div className="hero-enter flex flex-wrap items-center gap-x-6 gap-y-2 pt-1" style={delay(400)}>
                <Link
                  href="/signup?role=seeker"
                  className="group press inline-flex min-h-14 items-center justify-center gap-2 rounded-pill bg-accent px-7 text-lead font-semibold text-on-accent transition-colors duration-(--motion-duration) ease-calm hover:bg-accent-strong"
                >
                  Find a job
                  <ArrowRightIcon className="transition-transform duration-(--motion-duration) ease-press group-hover:translate-x-0.5" />
                </Link>
                <Link
                  href="/signup?role=employer"
                  className="group press inline-flex min-h-touch items-center gap-3 rounded-pill pr-2 text-body font-semibold text-on-hero"
                >
                  <span className="flex size-11 items-center justify-center rounded-pill border border-on-hero-soft/50 bg-hero-raised transition-colors duration-(--motion-duration) ease-calm group-hover:bg-hero">
                    <UsersIcon />
                  </span>
                  Hire talent
                </Link>
              </div>
            </div>
          </section>
        </div>

        <section id="what-it-is-for" aria-labelledby="for-title" className={`${frame} scroll-mt-6 pt-20 pb-6 lg:pt-28`}>
          <div data-reveal className="flex max-w-2xl flex-col gap-4">
            <p className={eyebrow}>What it is for</p>
            <h2 id="for-title" className="font-editorial text-landing-title font-normal text-ink">
              A simpler way to find <em className="text-accent-on-cream">work</em> and{" "}
              <em className="text-accent-on-cream">people</em>.
            </h2>
          </div>
          <ul className="mt-10 grid gap-5 md:grid-cols-3">
            {cards.map(({ Icon, tone, title, who, text }, i) => (
              <li key={title} data-reveal style={place(i + 1)}>
                <div className="lift flex h-full flex-col gap-5 rounded-card bg-surface p-6 shadow-card sm:p-7">
                  <span aria-hidden="true" className={`${tile} ${tone} ${gloss}`}>
                    <Icon className="relative z-10 size-6" />
                  </span>
                  <div className="flex min-w-0 flex-col gap-2">
                    <p className="text-small font-medium text-ink-soft">{who}</p>
                    <h3 className="text-headline font-bold">{title}</h3>
                    <p className="text-ink-soft">{text}</p>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section id="how-it-works" aria-labelledby="how-title" className={`${frame} scroll-mt-6 pt-20 pb-6 lg:pt-28`}>
          <div data-reveal className="flex flex-col gap-4">
            <p className={eyebrow}>Step by step</p>
            <h2 id="how-title" className="font-editorial text-landing-title font-normal text-ink">
              How it works
            </h2>
          </div>
          <div className="mt-10 flex flex-col gap-5">
            {steps.map((row, r) => (
              <div
                key={row.id}
                id={row.id}
                role="group"
                aria-labelledby={`${row.id}-title`}
                data-reveal
                style={place(r)}
                className="scroll-mt-6 rounded-card bg-surface p-6 shadow-card sm:p-8"
              >
                <h3 id={`${row.id}-title`} className="text-headline font-bold">
                  {row.title}
                </h3>
                <ol className="steps mt-6 grid gap-6 md:grid-cols-3 md:gap-8">
                  {row.items.map(({ name, text }) => (
                    <li key={name} className="flex min-w-0 flex-col gap-2 border-t border-hairline pt-4">
                      <span
                        aria-hidden="true"
                        className="step-number font-editorial text-4xl leading-none text-accent-on-cream"
                      />
                      <p className="text-lead font-semibold">{name}</p>
                      <p className="text-small text-ink-soft">{text}</p>
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        </section>

        <section id="courses" aria-labelledby="courses-title" className={`${frame} scroll-mt-6 py-20 lg:py-28`}>
          <div
            data-reveal
            className="flex flex-col gap-6 rounded-hero bg-hero p-7 sm:flex-row sm:items-center sm:justify-between sm:p-12"
          >
            <div className="flex min-w-0 flex-col gap-3">
              <h2 id="courses-title" className="font-editorial text-landing-title font-normal text-on-hero">
                Short courses to build skills
              </h2>
              <p className="max-w-[44ch] text-lead text-on-hero-soft">
                Learn something new while you look for work. Details are coming soon.
              </p>
            </div>
            <span
              aria-hidden="true"
              className={`${tile} ${gloss} size-16 shrink-0 bg-linear-to-br from-tile-green-from to-tile-green-to`}
            >
              <CapIcon className="relative z-10 size-8" />
            </span>
          </div>
        </section>
      </main>

      <footer className="border-t border-hairline pb-[env(safe-area-inset-bottom)]">
        <div className={`${frame} flex flex-col gap-10 py-12 md:flex-row md:justify-between`}>
          <div className="flex max-w-xs flex-col gap-1">
            <Wordmark />
            <p className="text-small text-ink-soft">Work · Learn · Grow</p>
          </div>
          <nav aria-label="Footer" className="grid grid-cols-2 gap-x-10 gap-y-8 sm:grid-cols-3">
            {footerColumns.map((col) => (
              <div key={col.title} className="flex min-w-0 flex-col">
                <h2 className="pb-1 text-small font-semibold tracking-[0.1em] text-ink uppercase">{col.title}</h2>
                <ul className="flex flex-col">
                  {col.links.map((link) => (
                    <li key={link.href}>
                      <Link
                        href={link.href}
                        className="inline-flex min-h-touch min-w-touch items-center text-small text-ink-soft underline-offset-4 hover:text-ink hover:underline"
                      >
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
      </footer>
    </div>
  );
}
