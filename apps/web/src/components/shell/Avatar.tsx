import { initialsOf } from "./initials";

/** A round avatar with the person's initials. Decoration: the name is always next to it or on the button. */
export function Avatar({ name, className = "size-10" }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-linear-to-br from-tile-blue-from to-tile-blue-to text-small font-bold text-on-hero shadow-sidebar-tile ${className}`}
    >
      {initialsOf(name)}
    </span>
  );
}
