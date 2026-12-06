import type { LucideIcon } from "lucide-react";

export type Icon3DTone = "ember" | "gold" | "moss" | "sky" | "ink" | "paper";

/** Tile size in px and the glyph inside it. The look lives in styles/admin-theme.css (.ac-tile). */
const SIZES = { sm: { box: 40, icon: 20 }, md: { box: 56, icon: 26 } } as const;

/** A textured tile with a line icon on it. Decoration only: the text beside it names it. */
export function Icon3D({ icon: Icon, tone = "ember", size = "sm", className = "" }: { icon: LucideIcon; tone?: Icon3DTone; size?: keyof typeof SIZES; className?: string }) {
  const s = SIZES[size];
  return (
    <span aria-hidden="true" data-tone={tone} className={`ac-tile ${className}`} style={{ width: s.box, height: s.box }}>
      <Icon width={s.icon} height={s.icon} strokeWidth={2} aria-hidden="true" />
    </span>
  );
}
