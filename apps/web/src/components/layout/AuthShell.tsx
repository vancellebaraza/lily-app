import Image from "next/image";
import { FeatureChips, PitchHeadline, pitchSentence } from "./Pitch";
import { Wordmark } from "./Wordmark";

/**
 * The frame for login and signup: a full-screen photo, the pitch on the left and one card on the
 * right (a single column on a phone). It stays in place while the card switches between tabs.
 * The photo is decoration, so it has no alt text. A pale scrim keeps text on it readable.
 */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative isolate min-h-dvh overflow-x-clip bg-canvas">
      <Image
        src="/images/auth-background.jpg"
        alt=""
        fill
        priority
        sizes="100vw"
        className="-z-20 object-cover object-[30%_center]"
      />
      {/* Veil: strong on a phone where text sits over the whole photo, fading out on the right
          of a wide screen where the card sits on the dark side of the photo. */}
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-10 bg-scrim lg:bg-transparent lg:bg-[linear-gradient(to_right,var(--color-scrim)_0%,var(--color-scrim)_50%,transparent_78%)]"
      />

      <div
        className="mx-auto grid min-h-dvh w-full max-w-wide grid-cols-1 gap-8 px-4 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] lg:grid-cols-[minmax(0,1fr)_minmax(0,var(--container-auth))] lg:items-center lg:gap-16 lg:px-10"
      >
        <section aria-label="Welcome" className="flex min-w-0 flex-col gap-6 lg:h-full lg:justify-between lg:py-10">
          <div className="flex flex-col">
            <Wordmark />
            <p className="text-small font-medium text-ink-soft">Work · Learn · Grow</p>
          </div>

          <div className="flex max-w-xl flex-col gap-4 lg:gap-5">
            <PitchHeadline />
            <p className="hidden max-w-[28ch] text-lead sm:block text-ink-soft lg:max-w-[34ch]">
              {pitchSentence}
            </p>
          </div>

          <FeatureChips className="hidden lg:flex" />
        </section>

        <main id="main" className="w-full min-w-0 self-center justify-self-center lg:justify-self-end">
          {children}
        </main>
      </div>
    </div>
  );
}
