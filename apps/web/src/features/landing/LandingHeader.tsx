"use client";

import Link from "next/link";
import { Wordmark } from "@/components/layout/Wordmark";
import { buttonClass } from "@/components/ui/Button";
import { homeFor } from "@/features/auth/routes";
import { useSession } from "@/features/auth/session";

/**
 * The top bar of the landing page. Visitors see Log in and Sign up; someone who is already
 * signed in sees one button that takes them to their own home.
 */
export function LandingHeader() {
  const { user } = useSession();

  return (
    <header className="absolute inset-x-0 top-0 z-10 pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex min-h-header w-full max-w-wide items-center py-2 justify-between gap-2 pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] lg:px-10">
        <Wordmark />
        <nav aria-label="Account" className="flex items-center gap-1 rounded-pill bg-surface p-1 shadow-card">
          {user ? (
            <Link href={homeFor(user)} className={buttonClass("primary", "press px-5")}>
              Open app
            </Link>
          ) : (
            <>
              <Link href="/login" className={buttonClass("quiet", "press px-4")}>
                Log in
              </Link>
              <Link href="/signup" className={buttonClass("primary", "press px-5")}>
                Sign up
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
