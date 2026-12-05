import Image from "next/image";
import { Wordmark } from "./Wordmark";
import "./auth-frame.css";

/**
 * The frame for login and signup. The photo fills the screen behind everything and stays put
 * (fixed), and the form sits in front of it on one centred frosted glass card: about 440px wide
 * on a desktop, the full width less a margin on a phone. When the card is taller than the screen
 * (signup on a small phone, or with the keyboard open) the page scrolls and the photo stays.
 *
 * It lives in the (auth) layout, so the photo and the card stay mounted when someone switches
 * between login and signup; only the form inside the card changes. The photo carries no text.
 * Its focal point is on the two faces, which sit a little above the middle of the picture.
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
          className="auth-photo object-cover object-[51%_30%]"
        />
        <div aria-hidden="true" className="auth-scrim absolute inset-0" />
      </aside>

      <main
        id="main"
        className="flex min-h-dvh items-center justify-center pt-[max(1.5rem,env(safe-area-inset-top))] pr-[max(1rem,env(safe-area-inset-right))] pb-[max(1.5rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] sm:py-10"
      >
        <div
          data-testid="auth-glass"
          className="auth-glass w-full max-w-auth-glass min-w-0 rounded-auth-glass px-5 pt-5 pb-3 sm:px-8 sm:pt-7 sm:pb-5"
        >
          <Wordmark size="lg" priority />
          <div className="pt-3">{children}</div>
        </div>
      </main>
    </div>
  );
}
