import Link from "next/link";

/** The text wordmark. Swap this one component when the brand is decided. */
export function Wordmark({ href = "/" }: { href?: string }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-touch min-w-touch items-center text-headline font-semibold tracking-tight text-ink"
      aria-label="Lily home"
    >
      Lily
    </Link>
  );
}
