/**
 * The frame the hero card and the top bar share, so the bar sits exactly on the card. The card
 * is as wide as the window: inset 12px (16px from 640px up, 14px from 1280px up) from the left,
 * right and top edges, and never closer than the notch or rounded corners (safe-area insets).
 * There is no width cap: wide windows get more navy, not more cream.
 */
export const heroFrame =
  "w-full pt-[max(0.75rem,env(safe-area-inset-top))] pr-[max(0.75rem,env(safe-area-inset-right))] pl-[max(0.75rem,env(safe-area-inset-left))] sm:pt-[max(1rem,env(safe-area-inset-top))] sm:pr-[max(1rem,env(safe-area-inset-right))] sm:pl-[max(1rem,env(safe-area-inset-left))] xl:pt-[max(0.875rem,env(safe-area-inset-top))] xl:pr-[max(0.875rem,env(safe-area-inset-right))] xl:pl-[max(0.875rem,env(safe-area-inset-left))]";

/** The inner column of the hero (wordmark, nav, headline, buttons): centred, so on very wide windows the content stays put. */
export const heroInner = "mx-auto w-full max-w-hero-content";
