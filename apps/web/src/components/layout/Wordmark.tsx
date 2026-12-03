import Link from "next/link";
import { BrandLogo } from "@/components/brand/Brand";

const HEIGHTS = { sm: 40, md: 48, lg: 64 } as const;

/**
 * The Apptitude logo as a home link. `light` is for a dark surface: the logo has dark lettering, so it sits on
 * a small white plate there.
 */
export function Wordmark({ href = "/", tone = "default", size = "md", priority = false }: { href?: string; tone?: "default" | "light"; size?: keyof typeof HEIGHTS; priority?: boolean }) {
  return (
    <Link
      href={href}
      aria-label="Apptitude home"
      className={`inline-flex min-h-touch min-w-touch items-center ${tone === "light" ? "rounded-squircle bg-surface px-2 py-1" : ""}`}
    >
      <BrandLogo height={tone === "light" ? HEIGHTS[size] - 8 : HEIGHTS[size]} priority={priority} />
    </Link>
  );
}
