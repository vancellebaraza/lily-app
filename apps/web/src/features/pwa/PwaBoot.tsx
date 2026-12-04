"use client";

import { useEffect, useRef, useState } from "react";
import { listenForInstall } from "./installStore";
import "./pwa.css";

/** Changes with every build, so each deploy installs a new worker (see next.config.ts). */
const VERSION = process.env.NEXT_PUBLIC_BUILD_ID ?? "dev";

/**
 * Registers the service worker (production builds only) and shows "New version available"
 * when a newer one is waiting. In development it removes any worker left over from a
 * production check, so it can never hide changes while we work.
 */
export function PwaBoot() {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  const wantsReload = useRef(false);

  useEffect(() => {
    listenForInstall();
    if (!("serviceWorker" in navigator)) return;
    const sw = navigator.serviceWorker;

    if (process.env.NODE_ENV !== "production") {
      void sw
        .getRegistrations()
        .then((all) => all.forEach((registration) => void registration.unregister()));
      return;
    }

    // Reload only when the person asked for the new version, not when the first worker takes over.
    const onControllerChange = () => {
      if (!wantsReload.current) return;
      wantsReload.current = false;
      window.location.reload();
    };
    sw.addEventListener("controllerchange", onControllerChange);

    let cancelled = false;
    sw.register(`/sw.js?v=${encodeURIComponent(VERSION)}`, { scope: "/" })
      .then((registration) => {
        // A waiting worker matters only when an older one already runs this page.
        const check = () => {
          if (!cancelled && registration.waiting && sw.controller) setWaiting(registration.waiting);
        };
        check();
        registration.addEventListener("updatefound", () => {
          const next = registration.installing;
          next?.addEventListener("statechange", () => {
            if (next.state === "installed") check();
          });
        });
      })
      .catch(() => {
        /* No worker means no offline page; the app itself works the same. */
      });

    return () => {
      cancelled = true;
      sw.removeEventListener("controllerchange", onControllerChange);
    };
  }, []);

  if (!waiting) return null;

  function refresh() {
    wantsReload.current = true;
    waiting?.postMessage({ type: "SKIP_WAITING" });
  }

  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-0 top-0 z-50 flex justify-center p-3 pt-[max(0.75rem,env(safe-area-inset-top))]"
    >
      <div className="pwa-pop rounded-pill bg-ink text-small text-on-accent shadow-toast pointer-events-auto flex items-center gap-3 py-1 pr-1 pl-5">
        <span>New version available.</span>
        <button
          type="button"
          onClick={refresh}
          className="press min-h-touch rounded-pill bg-surface text-ink focus-visible:outline-surface px-4 font-medium focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          Refresh
        </button>
        <button
          type="button"
          onClick={() => setWaiting(null)}
          aria-label="Not now"
          className="press min-h-touch min-w-touch rounded-pill text-on-accent focus-visible:outline-surface grid place-items-center focus-visible:outline-2"
        >
          <span aria-hidden="true">✕</span>
        </button>
      </div>
    </div>
  );
}
