"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { LoginForm } from "./LoginForm";
import { roleFromParam, SignupForm } from "./SignupForm";

export type AuthTab = "login" | "signup";

const TABS: readonly { id: AuthTab; label: string; path: string; title: string }[] = [
  { id: "login", label: "Login", path: "/login", title: "Log in · Apptitude" },
  { id: "signup", label: "Sign Up", path: "/signup", title: "Create account · Apptitude" },
];

/** How long the old form takes to fade out before the new one is put in. */
const OUT_MS = 120;

function tabFromPath(path: string): AuthTab {
  return path.startsWith("/signup") ? "signup" : "login";
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

type Phase = "in" | "out" | "pre";

/**
 * One card with two tabs. Switching never reloads the page: the address is updated with
 * history.pushState, the tab indicator slides, the old form fades out, the new one fades in
 * with a small rise, and the card eases to its new height.
 *
 * Motion plan (see DESIGN.md): opacity and transform only, except the card height, which is
 * the one deliberate layout transition so the page below does not jump. A second click while
 * moving simply retargets: the timer restarts and CSS transitions continue from where they are.
 */
export function AuthCard() {
  const pathname = usePathname();
  const roleParam = roleFromParam(useSearchParams().get("role"));

  const [target, setTarget] = useState<AuthTab>(() => tabFromPath(pathname));
  const [shown, setShown] = useState<AuthTab>(target);
  const [phase, setPhase] = useState<Phase>("in");
  // The first run rises piece by piece (auth-frame.css). It is dropped at the first switch, or
  // once it has played, so a later switch uses only the card's own fade.
  const [intro, setIntro] = useState(true);

  const targetRef = useRef(target);
  const shownRef = useRef(shown);
  const timer = useRef<number | undefined>(undefined);
  const frame = useRef<number | undefined>(undefined);
  const focusField = useRef(false);
  const tabRefs = useRef<Record<AuthTab, HTMLButtonElement | null>>({ login: null, signup: null });
  const panelRef = useRef<HTMLDivElement>(null);

  function commit(next: AuthTab) {
    shownRef.current = next;
    setShown(next);
  }

  function select(next: AuthTab, options: { push?: boolean; focusField?: boolean } = {}) {
    const { push = true, focusField: wantFocus = false } = options;
    if (next === targetRef.current) return;
    setIntro(false);
    targetRef.current = next;
    setTarget(next);
    focusField.current = wantFocus;

    const tab = TABS.find((item) => item.id === next)!;
    if (push) window.history.pushState(null, "", tab.path);
    document.title = tab.title;

    window.clearTimeout(timer.current);
    window.cancelAnimationFrame(frame.current ?? 0);

    // Back to the form that is still on screen: just fade it back in.
    if (next === shownRef.current) {
      setPhase("in");
      return;
    }
    if (prefersReducedMotion()) {
      commit(next);
      setPhase("in");
      return;
    }
    setPhase("out");
    timer.current = window.setTimeout(() => {
      commit(targetRef.current);
      setPhase("pre");
      // Two frames so the browser paints the starting state before the transition begins.
      frame.current = window.requestAnimationFrame(() => {
        frame.current = window.requestAnimationFrame(() => setPhase("in"));
      });
    }, OUT_MS);
  }

  // The back and forward buttons move between /login and /signup.
  useEffect(() => {
    const onPop = () => select(tabFromPath(window.location.pathname), { push: false });
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
    // select only reads refs and stable setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      window.cancelAnimationFrame(frame.current ?? 0);
    },
    [],
  );

  useEffect(() => {
    const done = window.setTimeout(() => setIntro(false), 700);
    return () => window.clearTimeout(done);
  }, []);

  // After a switch from the footer link (which disappears), put the cursor in the first field.
  useEffect(() => {
    if (!focusField.current || phase !== "in" || shown !== target) return;
    focusField.current = false;
    panelRef.current?.querySelector<HTMLInputElement>("input:not([type=radio])")?.focus({ preventScroll: true });
  }, [phase, shown, target]);

  // Animate the card height. Measured with ResizeObserver so an error message, or a hint
  // appearing, eases the card too. Nothing is set until the first measurement (no jump on load).
  const innerRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | undefined>(undefined);
  const [measured, setMeasured] = useState(false);
  useEffect(() => {
    const node = innerRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      setHeight(Math.ceil(entry.contentRect.height));
      setMeasured(true);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  function onKeyDown(event: React.KeyboardEvent) {
    const index = TABS.findIndex((item) => item.id === targetRef.current);
    let next: number | null = null;
    if (event.key === "ArrowRight") next = (index + 1) % TABS.length;
    else if (event.key === "ArrowLeft") next = (index + TABS.length - 1) % TABS.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = TABS.length - 1;
    if (next === null) return;
    event.preventDefault();
    const id = TABS[next].id;
    tabRefs.current[id]?.focus();
    select(id);
  }

  const activeIndex = TABS.findIndex((item) => item.id === target);
  const footer =
    shown === "login"
      ? { text: "Don’t have an account?", link: "Sign up", to: "signup" as const, href: "/signup" }
      : { text: "Already have an account?", link: "Log in", to: "login" as const, href: "/login" };

  return (
    <div className="w-full">
      <div role="tablist" aria-label="Account" onKeyDown={onKeyDown} className="relative grid grid-cols-2">
        {TABS.map((tab) => {
          const selected = tab.id === target;
          return (
            <button
              key={tab.id}
              ref={(node) => {
                tabRefs.current[tab.id] = node;
              }}
              type="button"
              role="tab"
              id={`auth-tab-${tab.id}`}
              aria-selected={selected}
              aria-controls="auth-panel"
              tabIndex={selected ? 0 : -1}
              onClick={() => select(tab.id)}
              className={
                "press inline-flex min-h-14 items-center justify-center rounded-control font-display text-body font-semibold " +
                "transition-colors duration-(--motion-duration) ease-calm " +
                (selected ? "text-ink" : "text-ink-soft hover:text-ink")
              }
            >
              {tab.label}
            </button>
          );
        })}
        <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-px bg-hairline" />
        {/* The indicator is as wide as half the row and slides with transform only. */}
        <div
          aria-hidden="true"
          className="absolute bottom-0 left-0 h-0.5 w-1/2 bg-accent transition-transform duration-(--motion-duration) ease-calm"
          style={{ transform: `translateX(${activeIndex * 100}%)` }}
        />
      </div>

      <div
        className={
          "-m-2 overflow-hidden p-2 " +
          (measured ? "transition-[height] duration-(--motion-duration) ease-calm" : "")
        }
        style={{ height: height === undefined ? undefined : height + 16 }}
      >
        <div ref={innerRef}>
          <div
            ref={panelRef}
            role="tabpanel"
            id="auth-panel"
            aria-labelledby={`auth-tab-${shown}`}
            data-phase={phase}
            className={
              "flex flex-col gap-6 pt-8 pb-3 sm:pb-4 " +
              (intro ? "auth-intro " : "") +
              "transition-[opacity,transform] duration-(--motion-duration) ease-calm " +
              "data-[phase=out]:opacity-0 data-[phase=out]:duration-120 " +
              "data-[phase=pre]:translate-y-2 data-[phase=pre]:opacity-0 data-[phase=pre]:transition-none"
            }
          >
            {shown === "login" ? <LoginForm key="login" /> : <SignupForm key="signup" defaultRole={roleParam} />}

            <p
              className="auth-foot text-center text-small text-ink-soft"
              style={{ "--i": shown === "login" ? 4 : 7 } as React.CSSProperties}
            >
              {footer.text}{" "}
              <a
                href={footer.href}
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                  event.preventDefault();
                  select(footer.to, { focusField: true });
                }}
                className="inline-flex min-h-touch items-center font-medium text-accent underline"
              >
                {footer.link}
              </a>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
