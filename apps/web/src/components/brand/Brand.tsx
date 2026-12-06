import Image from "next/image";

/** The logo files in public/, as supplied in the brand pack. */
const LOGO = { webp: "/apptitude-logo.webp", png: "/apptitude-logo.png", width: 981, height: 585 } as const;
const TILE = "/sidebar-tile-512.png";

/**
 * The square brand tile (the mark on white), for the sidebar and the phone top bars. Decoration: the link
 * or text beside it carries the name, so the picture has empty alt text.
 */
export function BrandTile({ size = 40, className = "" }: { size?: number; className?: string }) {
  return (
    <Image
      src={TILE}
      alt=""
      width={size}
      height={size}
      sizes={`${size}px`}
      className={`shrink-0 rounded-squircle bg-surface object-contain ${className}`}
    />
  );
}

/**
 * The stacked logo (mark and "Apptitude"). WebP for browsers that take it, PNG otherwise. Width and height
 * are always set, so nothing moves while it loads. `alt` is empty when the link around it is named.
 */
export function BrandLogo({ height = 48, alt = "", priority = false, className = "" }: { height?: number; alt?: string; priority?: boolean; className?: string }) {
  const width = Math.round((height * LOGO.width) / LOGO.height);
  return (
    <picture className="contents">
      <source srcSet={LOGO.webp} type="image/webp" />
      <Image src={LOGO.png} alt={alt} width={width} height={height} priority={priority} unoptimized className={`block h-auto ${className}`} style={{ width, height }} />
    </picture>
  );
}
