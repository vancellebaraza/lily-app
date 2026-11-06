const SIZE = 130;
const STROKE = 14;
const RADIUS = (SIZE - STROKE) / 2;
const LENGTH = 2 * Math.PI * RADIUS;

/**
 * A ring that shows `percent` (0 to 100, the number the API sent) with a thick rounded stroke in the
 * accent gradient. Inside: how many of the eight items are done, in the serif. The ring is a meter for
 * assistive tech (the percent). With `animate` it draws from empty once (ring-draw in app-shell.css);
 * without it, or with reduced motion, it just shows.
 */
export function ProgressRing({
  percent,
  done,
  total,
  animate,
  label = "Profile completeness",
}: {
  percent: number;
  done: number;
  total: number;
  animate: boolean;
  /** The meter's name for assistive tech. */
  label?: string;
}) {
  const value = Math.min(100, Math.max(0, Math.round(percent)));
  const complete = value === 100;
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      aria-valuetext={`${value} percent, ${done} of ${total} done`}
      className="relative size-[8.125rem] shrink-0"
    >
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="size-full -rotate-90" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id="ring-gradient" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="var(--color-tile-blue-from)" />
            <stop offset="1" stopColor="var(--color-tile-blue-to)" />
          </linearGradient>
        </defs>
        <circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} fill="none" strokeWidth={STROKE} className="stroke-accent-tint" />
        <circle
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={RADIUS}
          fill="none"
          strokeWidth={STROKE}
          strokeLinecap="round"
          strokeDasharray={LENGTH}
          strokeDashoffset={LENGTH * (1 - value / 100)}
          stroke={complete ? "var(--color-success)" : "url(#ring-gradient)"}
          className={animate ? "ring-draw" : ""}
          style={{ ["--ring-length" as string]: LENGTH }}
        />
      </svg>
      <span className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-editorial text-[2.5rem] leading-none tabular-nums">{done}</span>
        <span className="mt-1 text-small text-ink-soft">of {total}</span>
      </span>
    </div>
  );
}
