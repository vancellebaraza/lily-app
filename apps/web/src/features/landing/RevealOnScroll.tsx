"use client";

import { useEffect } from "react";

/**
 * Marks every `[data-reveal]` on the page as shown once it scrolls into view, and only once.
 * The CSS (landing.css) does the movement: a 16px rise and a fade, as transitions. Nothing is
 * hidden unless scripts run, and nothing moves for people who ask for reduced motion.
 */
export function RevealOnScroll() {
  useEffect(() => {
    const items = document.querySelectorAll<HTMLElement>("[data-reveal]");
    if (typeof IntersectionObserver === "undefined") {
      items.forEach((el) => el.setAttribute("data-in", ""));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.setAttribute("data-in", "");
          observer.unobserve(entry.target);
        }
      },
      { rootMargin: "0px 0px -6% 0px", threshold: 0.08 },
    );
    items.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  return null;
}
