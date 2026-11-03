/**
 * The frame the hero card and the top bar share, so the bar sits exactly on the card: a centred
 * column that stops at --container-hero, inset 12px (16px from 640px up) from the screen edge,
 * and never closer than the notch or rounded corners (safe-area insets).
 */
export const heroFrame =
  "mx-auto w-full max-w-hero pt-[max(0.75rem,env(safe-area-inset-top))] pr-[max(0.75rem,env(safe-area-inset-right))] pl-[max(0.75rem,env(safe-area-inset-left))] sm:pt-[max(1rem,env(safe-area-inset-top))] sm:pr-[max(1rem,env(safe-area-inset-right))] sm:pl-[max(1rem,env(safe-area-inset-left))]";
