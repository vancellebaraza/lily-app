import type { Metadata } from "next";
import { BrandLogo } from "@/components/brand/Brand";
import { TryAgain } from "./TryAgain";

export const metadata: Metadata = {
  title: "Offline · Apptitude",
  robots: { index: false, follow: false },
};

/**
 * Shown by the service worker when a page cannot load because there is no connection. It is the
 * same for everyone and holds no personal data, so the worker may keep a copy.
 */
export default function OfflinePage() {
  return (
    <main
      id="main"
      className="max-w-narrow mx-auto flex min-h-dvh flex-col items-center justify-center gap-6 px-6 py-12 text-center"
    >
      <BrandLogo height={56} />
      <div className="flex flex-col gap-2">
        <h1 className="font-display text-headline font-semibold">You are offline</h1>
        <p className="text-body text-ink-soft">Check your connection and try again.</p>
      </div>
      <TryAgain />
    </main>
  );
}
