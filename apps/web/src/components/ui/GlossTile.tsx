const tones = {
  blue: "from-tile-blue-from to-tile-blue-to shadow-tile-blue",
  amber: "from-tile-amber-from to-tile-amber-to shadow-tile-amber",
  green: "from-tile-green-from to-tile-green-to shadow-tile-green",
  teal: "from-tile-teal-from to-tile-teal-to shadow-tile-teal",
  violet: "from-tile-violet-from to-tile-violet-to shadow-tile-violet",
  red: "from-tile-red-from to-tile-red-to shadow-tile-red",
} as const;

export type TileTone = keyof typeof tones;

/* A soft highlight across the top half is what makes the tile look glossy. */
const gloss =
  "after:pointer-events-none after:absolute after:inset-x-1 after:top-px after:h-1/2 after:rounded-t-[0.75rem] after:bg-linear-to-b after:from-white/45 after:to-transparent after:content-['']";

/**
 * A glossy rounded icon tile with a soft shadow in its own colour. Decoration: the text beside it says
 * the same thing. `squircle` is the 48px, 16px-radius tile of the seeker home cards.
 */
export function GlossTile({
  tone,
  className = "size-13",
  squircle = false,
  children,
}: {
  tone: TileTone;
  className?: string;
  squircle?: boolean;
  children: React.ReactNode;
}) {
  return (
    <span
      aria-hidden="true"
      className={`relative flex shrink-0 items-center justify-center text-on-hero bg-linear-to-br ${
        squircle ? "size-12 rounded-squircle-lg" : "rounded-tile"
      } ${tones[tone]} ${gloss} ${className}`}
    >
      <span className="relative z-10 flex">{children}</span>
    </span>
  );
}
