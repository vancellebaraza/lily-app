"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/** The last page this tab showed. Module state, so it survives the template remounting. */
let lastPath: string | null = null;

/**
 * Wraps the content of a page (never the header or the shell) in a short enter-only fade.
 * Keyed by the address path: moving to another page mounts a fresh wrapper that fades in, while
 * a change that only touches the query string does not replay it. The old page is gone at once,
 * so a click never waits for anything and a quick back-and-forth cannot leave a page half-shown.
 *
 * After a navigation, focus moves to the new page's main heading (or the main landmark when the
 * heading has not arrived yet), so a screen reader announces where the person landed. Scroll
 * is left to Next, which restores it on back and forward. On the first load focus is left alone.
 */
export function PageEnter({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previous = lastPath;
    lastPath = pathname;
    const wrapper = ref.current;
    if (previous === null || previous === pathname || !wrapper) return;

    const active = document.activeElement;
    if (active && active !== document.body && wrapper.contains(active)) return; // something here already has focus

    const focusTarget = (el: HTMLElement) => {
      if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
      el.focus({ preventScroll: true });
    };
    const heading = wrapper.querySelector<HTMLElement>("h1");
    const main = wrapper.closest<HTMLElement>("main");
    if (heading) {
      focusTarget(heading);
      return;
    }
    if (!main) return;
    // The heading has not arrived yet (the page is still loading). Land on the main landmark now,
    // and move to the heading when it appears, unless the person has moved focus somewhere else.
    focusTarget(main);
    const observer = new MutationObserver(() => {
      const late = wrapper.querySelector<HTMLElement>("h1");
      if (!late) return;
      observer.disconnect();
      if (document.activeElement === main) focusTarget(late);
    });
    observer.observe(wrapper, { childList: true, subtree: true });
    const stop = window.setTimeout(() => observer.disconnect(), 4000);
    return () => {
      observer.disconnect();
      window.clearTimeout(stop);
    };
  }, [pathname]);

  return (
    <div key={pathname} ref={ref} className="page-enter">
      {children}
    </div>
  );
}
