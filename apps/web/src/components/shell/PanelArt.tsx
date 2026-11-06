/**
 * Small composed illustrations for the empty panels, about 96px, in the same two-tone style as the
 * button icons (ink outline, soft tinted body) over a soft gradient glow. No text, decorative.
 */

const line = { stroke: "#1d1d1f", strokeWidth: 1.75, strokeLinecap: "round", strokeLinejoin: "round" } as const;

function Sparkle({ x, y, s, fill }: { x: number; y: number; s: number; fill: string }) {
  return <path d={`M${x} ${y - s}c.4 ${s * 0.7} ${s * 0.3} ${s * 0.6} ${s} ${s}-${s * 0.7}.4-${s * 0.6} ${s * 0.3}-${s} ${s}-.4-${s * 0.7}-${s * 0.3}-${s * 0.6}-${s}-${s}.7-.4 ${s * 0.6}-${s * 0.3} ${s}-${s}Z`} fill={fill} />;
}

export function NotificationsArt() {
  return (
    <svg aria-hidden="true" focusable="false" width={96} height={96} viewBox="0 0 96 96">
      <defs>
        <radialGradient id="art-bell-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#ffd08a" stopOpacity="0.85" />
          <stop offset="100%" stopColor="#ffd08a" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="art-bell-body" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffe3b3" />
          <stop offset="100%" stopColor="#ffbf63" />
        </linearGradient>
      </defs>
      <circle cx="48" cy="50" r="46" fill="url(#art-bell-glow)" />
      <circle cx="48" cy="50" r="36" fill="none" stroke="#f2a43a" strokeOpacity="0.28" strokeWidth="1.5" />
      <circle cx="48" cy="50" r="44" fill="none" stroke="#f2a43a" strokeOpacity="0.14" strokeWidth="1.5" />
      <g transform="translate(24 24) scale(2)">
        <path
          d="M12 3.5c-3.3 0-5.5 2.5-5.5 5.8v3.3c0 .9-.4 1.7-1 2.4l-.9 1.1c-.4.5-.1 1.2.6 1.2h13.6c.7 0 1-.7.6-1.2l-.9-1.1a3.7 3.7 0 0 1-1-2.4V9.3c0-3.3-2.2-5.8-5.5-5.8Z"
          fill="url(#art-bell-body)"
          {...line}
          strokeWidth={1.75 / 2 + 0.4}
        />
        <path d="M9.7 18.7h4.6a2.3 2.3 0 0 1-4.6 0Z" fill="#f2a43a" {...line} strokeWidth={1.15} />
        <path d="M9.2 7.8c.5-1.3 1.5-2 2.6-2.2" fill="none" stroke="#fff" strokeOpacity="0.85" strokeWidth="1" strokeLinecap="round" />
      </g>
      <Sparkle x={16} y={22} s={4} fill="#f2a43a" />
      <Sparkle x={80} y={30} s={3} fill="#4f9bf0" />
      <Sparkle x={78} y={74} s={4.5} fill="#f2a43a" />
    </svg>
  );
}

export function MessagesArt() {
  return (
    <svg aria-hidden="true" focusable="false" width={96} height={96} viewBox="0 0 96 96">
      <defs>
        <radialGradient id="art-chat-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#8fc1fa" stopOpacity="0.8" />
          <stop offset="100%" stopColor="#8fc1fa" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="art-chat-back" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#d4e6fd" />
          <stop offset="100%" stopColor="#b4d4fb" />
        </linearGradient>
        <linearGradient id="art-chat-front" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#7db8f7" />
          <stop offset="100%" stopColor="#3f8fe8" />
        </linearGradient>
      </defs>
      <circle cx="48" cy="50" r="46" fill="url(#art-chat-glow)" />
      <path d="M20 20h38a8 8 0 0 1 8 8v20a8 8 0 0 1-8 8H34l-12 9V56a8 8 0 0 1-8-8V28a8 8 0 0 1 8-8Z" transform="translate(-2 -2)" fill="url(#art-chat-back)" {...line} />
      <path d="M44 38h32a8 8 0 0 1 8 8v18a8 8 0 0 1-8 8h-2v10l-12-10H44a8 8 0 0 1-8-8V46a8 8 0 0 1 8-8Z" fill="url(#art-chat-front)" {...line} />
      {[50, 60, 70].map((x) => (
        <circle key={x} cx={x} cy={55} r={2.6} fill="#fff" />
      ))}
      <Sparkle x={80} y={18} s={4} fill="#4f9bf0" />
      <Sparkle x={14} y={78} s={3} fill="#f2a43a" />
    </svg>
  );
}
