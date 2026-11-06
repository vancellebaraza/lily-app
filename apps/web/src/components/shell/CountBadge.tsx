"use client";

import { useState } from "react";

/** A whole number of unread items, or 0 for "none": bad input (negative, NaN, infinite, a fraction) is cleaned up. */
export function unreadCount(value: number | undefined | null): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.floor(value));
}

/** "Notifications, 3 unread" when there is something unread, otherwise just the label. */
export function withUnread(label: string, value: number | undefined | null): string {
  const count = unreadCount(value);
  return count > 0 ? `${label}, ${count} unread` : label;
}

/**
 * The small count on a top bar button. Hidden at 0, shows 1 to 9, then "9+". It is decorative: the
 * button's name carries the count (see `withUnread`). When the count goes up it pops in once.
 */
export function CountBadge({ count }: { count: number }) {
  const value = unreadCount(count);
  const [previous, setPrevious] = useState(value);
  const [pops, setPops] = useState(0);
  if (value !== previous) {
    setPrevious(value);
    if (value > previous) setPops(pops + 1);
  }
  if (value === 0) return null;
  return (
    <span key={pops} aria-hidden="true" data-pop={pops > 0 || undefined} className="count-badge">
      {value > 9 ? "9+" : value}
    </span>
  );
}
