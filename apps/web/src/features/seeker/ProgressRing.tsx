const SIZE = 112;
const STROKE = 10;
const RADIUS = (SIZE - STROKE) / 2;
const LENGTH = 2 * Math.PI * RADIUS;

/**
 * A ring that shows `percent` (0 to 100, the number the API sent). The number inside is plain text;
 * the ring is a meter for assistive tech. With `animate` it draws from empty once (ring-draw in
 * app-shell.css); without it, or with reduced motion, it just shows.
 */
export function ProgressRing({ percent, animate }: { percent: number; animate: boolean }) {
  const value = Math.min(100, Math.max(0, Math.round(percent)));
  const complete = value === 100;
  return (
    <div
      role="meter"
      aria-label="Profile completeness"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      aria-valuetext={`${value} percent`}
      className="relative size-28 shrink-0"
    >
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="size-full -rotate-90" aria-hidden="true" focusable="false">
        <circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} fill="none" strokeWidth={STROKE} className="stroke-hairline" />
        <circle
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={RADIUS}
          fill="none"
          strokeWidth={STROKE}
          strokeLinecap="round"
          strokeDasharray={LENGTH}
          strokeDashoffset={LENGTH * (1 - value / 100)}
          className={`${complete ? "stroke-success" : "stroke-accent"} ${animate ? "ring-draw" : ""}`}
          style={{ ["--ring-length" as string]: LENGTH }}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-headline font-bold tabular-nums">{value}%</span>
    </div>
  );
}
