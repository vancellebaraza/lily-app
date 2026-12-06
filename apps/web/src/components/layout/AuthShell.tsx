import Image from "next/image";
import { Wordmark } from "./Wordmark";
import "./auth-frame.css";

/**
 * The frame for login and signup. The photo fills the screen behind everything and stays put
 * (fixed), and the form sits in front of it on one dark frosted glass card: centred on a phone
 * (the full width less a margin), on the right from 768px, and 7vw in from the right edge from
 * 1024px, about 440px wide, so the man on the left of the photo stays in view. The logo sits on
 * its small white plate, because its lettering is dark. When the card is taller than the screen
 * (signup on a small phone, or with the keyboard open) the page scrolls and the photo stays.
 *
 * It lives in the (auth) layout, so the photo and the card stay mounted when someone switches
 * between login and signup; only the form inside the card changes. The photo carries no text.
 * Its focal point is on the two faces, which sit a little above the middle of the picture; from
 * 768px it shifts a little so the man sits further left, clear of the card.
 */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative isolate min-h-dvh overflow-x-clip">
      <aside aria-label="Photo" className="fixed inset-0 -z-10 overflow-hidden bg-ink">
        <Image
          src="/images/auth-side.jpg"
          alt="Two young professionals smiling outside an office"
          fill
          loading="eager"
          fetchPriority="high"
          quality={80}
          sizes="100vw"
          className="auth-photo object-cover object-[51%_30%] md:object-[56%_30%]"
        />
        <div aria-hidden="true" className="auth-scrim absolute inset-0" />
      </aside>

      <main
        id="main"
        className="flex min-h-dvh items-center justify-center pt-[max(1.5rem,env(safe-area-inset-top))] pr-[max(1rem,env(safe-area-inset-right))] pb-[max(1.5rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] sm:py-10 md:justify-end md:pr-[max(2.5rem,env(safe-area-inset-right))] lg:pr-[max(7vw,env(safe-area-inset-right))]"
      >
        <div
          data-testid="auth-glass"
          className="auth-glass w-full max-w-auth-glass min-w-0 rounded-auth-glass px-5 pt-5 pb-3 sm:px-8 sm:pt-7 sm:pb-5"
        >
          {/* The slow light on the card's edge: a soft bloom just outside it and a thin ring on it.
              Decoration only; the colour follows the tab (auth-frame.css). */}
          <span aria-hidden="true" className="auth-glow auth-glow-halo">
            <span className="auth-glow-spin" />
          </span>
          <span aria-hidden="true" className="auth-glow auth-glow-ring">
            <span className="auth-glow-spin" />
          </span>
          <Wordmark size="lg" tone="light" priority />
          <div className="pt-3">{children}</div>
        </div>
      </main>
    </div>
  );
}
