import type { HTMLAttributes } from "react";

export function Card({ className = "", ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={`rounded-card bg-surface p-6 shadow-card sm:p-8 ${className}`.trim()}
      {...rest}
    />
  );
}
