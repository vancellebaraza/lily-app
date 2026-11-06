/**
 * Two-tone icons for the top bar and the panels: an ink outline (1.75, round ends) over a soft tinted
 * body. The colours come from CSS variables so the open state can fill them with the accent:
 * --hi-ink (outline), --hi-body (body), --hi-detail (dots, clapper). Decorative: the button carries the name.
 */

const stroke = { strokeWidth: 1.75, strokeLinecap: "round", strokeLinejoin: "round" } as const;

export function MessagesIcon({ size = 24, className = "" }: { size?: number; className?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" className={`hi hi-messages ${className}`}>
      <path
        className="hi-body"
        d="M6.5 4.5h11a3 3 0 0 1 3 3v6.2a3 3 0 0 1-3 3h-5.1L8.2 20v-3.3H6.5a3 3 0 0 1-3-3V7.5a3 3 0 0 1 3-3Z"
        {...stroke}
      />
      {[8.5, 12, 15.5].map((x, i) => (
        <circle key={x} className="hi-dot hi-detail" cx={x} cy={10.6} r={1.15} style={{ "--d": i } as React.CSSProperties} />
      ))}
    </svg>
  );
}

export function NotificationsIcon({ size = 24, className = "" }: { size?: number; className?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" className={`hi hi-notifications ${className}`}>
      <g className="hi-bell">
        <path
          className="hi-body"
          d="M12 3.5c-3.3 0-5.5 2.5-5.5 5.8v3.3c0 .9-.4 1.7-1 2.4l-.9 1.1c-.4.5-.1 1.2.6 1.2h13.6c.7 0 1-.7.6-1.2l-.9-1.1a3.7 3.7 0 0 1-1-2.4V9.3c0-3.3-2.2-5.8-5.5-5.8Z"
          {...stroke}
        />
        <path className="hi-clapper" d="M9.7 18.7h4.6a2.3 2.3 0 0 1-4.6 0Z" {...stroke} />
      </g>
    </svg>
  );
}
