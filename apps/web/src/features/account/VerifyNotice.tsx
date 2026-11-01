"use client";

import { useState } from "react";

/** Small reminder for people whose email is not verified yet. Dismissing lasts until the page reloads. */
export function VerifyNotice({ email }: { email: string }) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;

  return (
    <div role="status" className="border-b border-hairline bg-accent-tint">
      <div className="mx-auto flex w-full max-w-page items-center gap-2 py-1 pr-1 pl-4 text-small">
        <p className="flex-1 py-2">
          Please verify your email. We sent a link to <span className="font-medium">{email}</span>.
        </p>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          className="min-h-touch min-w-touch rounded-control font-medium text-accent-strong"
          aria-label="Dismiss email reminder"
        >
          ✕
        </button>
      </div>
    </div>
  );
}
