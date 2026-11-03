"use client";

import Link from "next/link";
import { Wordmark } from "@/components/layout/Wordmark";
import { ArrowRightIcon } from "@/components/ui/icons";
import { homeFor } from "@/features/auth/routes";
import { useSession } from "@/features/auth/session";
import { heroFrame } from "./frame";

const sections = [
  { href: "#how-it-works", label: "How it works" },
  { href: "#for-job-seekers", label: "For job seekers" },
  { href: "#for-employers", label: "For employers" },
  { href: "#courses", label: "Courses" },
] as const;

const pill =
  "press inline-flex min-h-touch min-w-touch shrink-0 items-center justify-center gap-2 rounded-pill px-4 text-small font-semibold whitespace-nowrap transition-colors duration-(--motion-duration) ease-calm sm:px-5";

/**
 * The top bar of the landing page, drawn over the hero card: wordmark on the left, a solid dark
 * pill of section links in the middle (wide screens only), and on the right Log in and Get
 * started, or one Open app for someone already signed in. It is a sibling of `<main>`, so it
 * is the page's banner; the frame classes line it up with the hero card beneath it.
 */
export function LandingHeader() {
  const { user } = useSession();

  return (
    <header className="absolute inset-x-0 top-0 z-20">
      <div className={heroFrame}>
        <div className="flex items-center justify-between gap-2 px-4 pt-3 sm:px-8 sm:pt-5 lg:grid lg:grid-cols-[1fr_auto_1fr] lg:px-14">
          <div className="hero-enter" style={{ "--d": 0 } as React.CSSProperties}>
            <Wordmark tone="light" />
          </div>

          <nav
            aria-label="Sections"
            className="hero-enter hidden items-center gap-1 rounded-pill bg-hero p-1 shadow-card lg:flex"
            style={{ "--d": 40 } as React.CSSProperties}
          >
            {sections.map(({ href, label }) => (
              <Link
                key={href}
                href={href}
                className="press inline-flex min-h-touch items-center rounded-pill px-4 text-small font-medium whitespace-nowrap text-on-hero-soft transition-colors duration-(--motion-duration) ease-calm hover:bg-hero-raised hover:text-on-hero"
              >
                {label}
              </Link>
            ))}
          </nav>

          <nav
            aria-label="Account"
            className="hero-enter flex items-center justify-end gap-2"
            style={{ "--d": 40 } as React.CSSProperties}
          >
            {user ? (
              <Link href={homeFor(user)} className={`${pill} group bg-on-hero text-hero hover:bg-on-hero-soft`}>
                Open app
                <ArrowRightIcon className="size-4 transition-transform duration-(--motion-duration) ease-press group-hover:translate-x-0.5" />
              </Link>
            ) : (
              <>
                <Link href="/login" className={`${pill} bg-hero text-on-hero hover:bg-hero-raised`}>
                  Log in
                </Link>
                <Link href="/signup" className={`${pill} group bg-on-hero text-hero hover:bg-on-hero-soft`}>
                  Get started
                  <ArrowRightIcon className="size-4 transition-transform duration-(--motion-duration) ease-press group-hover:translate-x-0.5" />
                </Link>
              </>
            )}
          </nav>
        </div>
      </div>
    </header>
  );
}
