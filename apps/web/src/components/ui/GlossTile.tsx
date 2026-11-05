const tones = {
  blue: "from-tile-blue-from to-tile-blue-to",
  amber: "from-tile-amber-from to-tile-amber-to",
  green: "from-tile-green-from to-tile-green-to",
  teal: "from-tile-teal-from to-tile-teal-to",
} as const;

export type TileTone = keyof typeof tones;

/* A soft highlight across the top half is what makes the tile look glossy. */
const gloss =
  "after:pointer-events-none after:absolute after:inset-x-1 after:top-px after:h-1/2 after:rounded-t-[0.9rem] after:bg-linear-to-b after:from-white/45 after:to-transparent after:content-['']";

/** A glossy rounded icon tile. Decoration: the text beside it says the same thing. */
export function GlossTile({
  tone,
  className = "size-13",
  children,
}: {
  tone: TileTone;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      aria-hidden="true"
      className={`relative flex shrink-0 items-center justify-center rounded-tile bg-linear-to-br text-on-hero shadow-tile ${tones[tone]} ${gloss} ${className}`}
    >
      <span className="relative z-10 flex">{children}</span>
    </span>
  );
}
