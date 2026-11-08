"use client";

import { useEffect, useState } from "react";
import "./cvhelper.css";

/**
 * The wait for an AI call. It takes several seconds, so it says what is happening in steps, shows a bar
 * that moves steadily toward the end and waits there (never a spinner that spins on its own), and after
 * a while says it is still working. Announced once, politely; the changing step line is not announced.
 */
export function Progress({ title, steps }: { title: string; steps: readonly string[] }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setElapsed((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const step = steps[Math.min(steps.length - 1, Math.floor(elapsed / 5))];
  return (
    <section aria-labelledby="ai-progress-title" className="rise-in flex flex-col gap-4 rounded-card-lg border border-card-edge bg-card-warm p-6 shadow-card-soft">
      <h1 id="ai-progress-title" className="text-display font-semibold">
        {title}
      </h1>
      <p role="status" className="text-ink-soft">
        This usually takes up to a minute. Please stay on this page.
      </p>
      <div aria-hidden="true" className="h-2.5 overflow-hidden rounded-pill bg-hairline">
        <div className="ai-bar h-full w-full rounded-pill bg-accent" />
      </div>
      <p aria-hidden="true" className="text-small font-semibold text-accent-strong">
        {step}
      </p>
      {elapsed >= 20 ? <p className="text-small text-ink-soft">Still working. Longer CVs take a little more time.</p> : null}
    </section>
  );
}
