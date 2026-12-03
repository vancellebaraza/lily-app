"use client";

import { useState } from "react";
import { initialsOf } from "./initials";

/**
 * A round avatar: the person's photo when there is one, else their initials. Decoration: the name is
 * always next to it or on the button. A photo link is short-lived, so if it stops loading the
 * initials come back instead of a broken image.
 */
export function Avatar({ name, src, className = "size-10" }: { name: string; src?: string | null; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const show = src && failed !== src;
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-linear-to-br from-tile-blue-from to-tile-blue-to text-small font-bold text-on-hero shadow-sidebar-tile ${className}`}
    >
      {show ? (
        // A plain img: the link is a signed storage URL (or a data URL in mock mode), which next/image cannot optimise.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" data-testid="avatar-photo" className="size-full object-cover" onError={() => setFailed(src)} />
      ) : (
        initialsOf(name)
      )}
    </span>
  );
}
