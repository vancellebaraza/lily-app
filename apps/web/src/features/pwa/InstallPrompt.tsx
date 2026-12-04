"use client";

import { Download, Share, X } from "lucide-react";
import Image from "next/image";
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import {
  clearInstallOffer,
  dismissedRecently,
  getInstallOffer,
  iosHintShown,
  isInstalled,
  isIosSafari,
  rememberDismiss,
  rememberIosHint,
  subscribeInstall,
} from "./installStore";
import "./pwa.css";

type Mode = "none" | "install" | "ios";

// Set once the iPhone how-to has shown in this page load, so it stays up until the person closes it.
let iosThisLoad = false;
let iosClosed = false;
const localListeners = new Set<() => void>();
const notifyLocal = () => localListeners.forEach((listener) => listener());

function subscribe(listener: () => void) {
  localListeners.add(listener);
  const stop = subscribeInstall(listener);
  return () => {
    localListeners.delete(listener);
    stop();
  };
}

function currentMode(): Mode {
  if (isInstalled()) return "none";
  if (getInstallOffer()) return dismissedRecently() ? "none" : "install";
  if (iosClosed) return "none";
  if (
    isIosSafari(navigator.userAgent, navigator.platform, navigator.maxTouchPoints) &&
    (iosThisLoad || !iosHintShown())
  )
    return "ios";
  return "none";
}

/** Nothing on the server: whether to show depends on the browser and on what was dismissed. */
const serverMode = (): Mode => "none";

/**
 * "Install Apptitude" for job seekers and employers. Chrome (Android and desktop) gets a button that
 * opens the browser's own install dialog; iPhone Safari, which has none, gets a one-time how-to.
 * Hidden when the app already runs installed, and for 30 days after "Not now".
 */
export function InstallPrompt() {
  const mode = useSyncExternalStore(subscribe, currentMode, serverMode);
  const [asking, setAsking] = useState(false);
  const titleId = useId();

  useEffect(() => {
    if (mode !== "ios" || iosThisLoad) return;
    iosThisLoad = true;
    rememberIosHint();
  }, [mode]);

  if (mode === "none") return null;

  async function install() {
    const offer = getInstallOffer();
    if (!offer) return;
    setAsking(true);
    try {
      await offer.prompt();
      const { outcome } = await offer.userChoice;
      if (outcome === "dismissed") rememberDismiss();
    } catch {
      /* The browser refused to show it; nothing more to do. */
    } finally {
      // An offer can be used once. Chrome sends a new one later if it still applies.
      setAsking(false);
      clearInstallOffer();
    }
  }

  function notNow() {
    if (mode === "ios") iosClosed = true;
    else rememberDismiss();
    notifyLocal();
    clearInstallOffer();
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center p-3 max-lg:pb-[calc(var(--shell-tabbar,0px)+0.75rem)] lg:justify-end lg:p-6">
      <section
        aria-labelledby={titleId}
        className="pwa-pop max-w-narrow rounded-card bg-surface text-ink shadow-toast pointer-events-auto relative flex w-full gap-3 p-4 pr-12"
      >
        <Image
          src="/apple-touch-icon.png"
          alt=""
          width={48}
          height={48}
          className="rounded-control size-12 shrink-0"
        />
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={titleId} className="text-body font-semibold">
            {mode === "ios" ? "Add Apptitude to your home screen" : "Install Apptitude"}
          </h2>
          {mode === "ios" ? (
            <p className="text-small text-ink-soft">
              Tap Share{" "}
              <Share
                aria-label="(the square with an arrow)"
                className="text-accent inline size-4 align-[-2px]"
              />
              , then <strong className="text-ink font-medium">Add to Home Screen</strong>.
            </p>
          ) : (
            <>
              <p className="text-small text-ink-soft">
                Open it from your home screen, like any other app.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={install}
                  disabled={asking}
                  className="press min-h-touch rounded-pill bg-accent text-small text-on-accent hover:bg-accent-strong focus-visible:outline-accent inline-flex items-center gap-2 px-4 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60"
                >
                  <Download aria-hidden="true" className="size-4" />
                  Install
                </button>
                <button
                  type="button"
                  onClick={notNow}
                  className="press min-h-touch rounded-pill text-small text-accent hover:bg-accent-tint focus-visible:outline-accent inline-flex items-center px-4 font-medium focus-visible:outline-2 focus-visible:outline-offset-2"
                >
                  Not now
                </button>
              </div>
            </>
          )}
        </div>
        <button
          type="button"
          onClick={notNow}
          aria-label={mode === "ios" ? "Close" : "Close, and don’t ask again for 30 days"}
          className="press rounded-pill text-ink-soft hover:bg-hairline focus-visible:outline-accent absolute top-1 right-1 grid size-11 place-items-center focus-visible:outline-2"
        >
          <X aria-hidden="true" className="size-5" />
        </button>
      </section>
    </div>
  );
}

/** For tests: forget what this page load has shown. */
export function resetInstallPromptForTests() {
  iosThisLoad = false;
  iosClosed = false;
}
