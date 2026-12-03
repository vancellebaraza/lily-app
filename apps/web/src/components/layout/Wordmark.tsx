import Link from "next/link";

/** The text wordmark. Swap this one component when the brand is decided. `light` is for a dark surface. */
export function Wordmark({ href = "/", tone = "default" }: { href?: string; tone?: "default" | "light" }) {
  return (
    <Link
      href={href}
      className={`inline-flex min-h-touch min-w-touch items-center text-headline font-semibold tracking-tight ${
        tone === "light" ? "text-on-hero" : "text-ink"
      }`}
      aria-label="Apptitude home"
    >
      Apptitude
    </Link>
  );
}
