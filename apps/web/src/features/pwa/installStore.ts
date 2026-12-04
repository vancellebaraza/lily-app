/**
 * The browser's install offer (Chrome on Android and desktop). It fires once, early in the page
 * load, often before the signed-in screens exist, so it is caught here at boot and kept until
 * the install card asks for it.
 */

export type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

let offer: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function subscribeInstall(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getInstallOffer(): InstallPromptEvent | null {
  return offer;
}

export function clearInstallOffer() {
  offer = null;
  emit();
}

let listening = false;

/** Start listening. Safe to call more than once. */
export function listenForInstall() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("beforeinstallprompt", (event) => {
    // Keep Chrome's own mini bar away; the card asks at a better moment.
    event.preventDefault();
    offer = event as InstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", clearInstallOffer);
}

/** True when the app is already open as an installed app. */
export function isInstalled(): boolean {
  if (typeof window === "undefined") return false;
  const standalone =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(display-mode: standalone)").matches;
  return standalone || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** iPhone or iPad Safari, where "Add to Home Screen" is the only way and there is no prompt. */
export function isIosSafari(userAgent: string, platform = "", touchPoints = 0): boolean {
  const ios = /iPhone|iPad|iPod/.test(userAgent) || (platform === "MacIntel" && touchPoints > 1);
  return ios && /Safari/.test(userAgent) && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(userAgent);
}

const DISMISS_KEY = "apptitude_install_dismissed_at";
const IOS_KEY = "apptitude_ios_install_hint_shown";
export const DISMISS_FOR_MS = 30 * 24 * 60 * 60 * 1000;

// Private browsing or a full disk can make storage throw; the card then just shows again later.
function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* nothing to do */
  }
}

export function dismissedRecently(now = Date.now()): boolean {
  const at = Number(read(DISMISS_KEY));
  return Number.isFinite(at) && at > 0 && now - at < DISMISS_FOR_MS;
}

export function rememberDismiss(now = Date.now()) {
  write(DISMISS_KEY, String(now));
}

export function iosHintShown(): boolean {
  return read(IOS_KEY) === "1";
}

export function rememberIosHint() {
  write(IOS_KEY, "1");
}
