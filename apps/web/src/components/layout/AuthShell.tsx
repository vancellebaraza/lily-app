import Image from "next/image";
import { Wordmark } from "./Wordmark";
import "./auth-frame.css";

/**
 * The frame for login and signup. From 1024px: one rounded container inset from the page edges,
 * the photo on the left (55%) and the white form panel on the right (45%). Below that: the photo
 * as a rounded banner on top and the form under it on the cream page.
 *
 * It lives in the (auth) layout, so the photo stays mounted when someone switches between login
 * and signup; only the form side changes. The photo is decoration (empty alt), carries no text
 * and has no overlay, so both faces and the banner in the picture stay clear.
 */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh overflow-x-clip bg-cream pt-[max(0.75rem,env(safe-area-inset-top))] pr-[max(0.75rem,env(safe-area-inset-right))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))] lg:p-(--auth-frame-inset)">
      <div className="grid grid-cols-1 lg:min-h-[max(40rem,calc(100svh-2*var(--auth-frame-inset)))] lg:grid-cols-[var(--auth-split-photo)_var(--auth-split-form)] lg:overflow-hidden lg:rounded-auth-frame lg:bg-surface lg:shadow-hero">
        <div
          aria-hidden="true"
          className="relative isolate h-[clamp(12.5rem,28vw+6rem,15rem)] overflow-hidden rounded-auth-frame lg:h-auto lg:rounded-none"
        >
          <Image
            src="/images/auth-graduates.png"
            alt=""
            fill
            priority
            quality={85}
            sizes="(min-width: 1024px) 55vw, 100vw"
            className="auth-photo object-cover object-[8%_20%] lg:object-[8%_50%]"
          />
        </div>

        <main id="main" className="mx-auto flex w-full max-w-narrow min-w-0 flex-col px-1 pb-8 lg:max-w-none lg:px-12 lg:pt-8 lg:pb-12 xl:px-16">
          <div className="pt-4 lg:pt-0">
            <Wordmark />
          </div>
          <div className="flex flex-1 items-center justify-center py-6 lg:py-10">
            <div className="w-full max-w-narrow">{children}</div>
          </div>
        </main>
      </div>
    </div>
  );
}
