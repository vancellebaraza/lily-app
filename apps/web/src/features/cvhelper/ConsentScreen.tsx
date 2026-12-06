"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import type { AiConsent } from "@/lib/api";
import { useAgree } from "./useCvHelper";

/** The plain-words list. It sits beside the exact wording from the API, which is shown as it is. */
const PLAIN = [
  "The helper reads your CV (or what you type) and suggests changes, rewrites it, or writes a new one.",
  "Before anything is sent, phone numbers, email addresses and links are taken out.",
  "What it gives back is only shown to you. This step does not share anything with employers.",
  "You decide what to use. Nothing changes on your profile unless you press Apply.",
  "You can stop using the helper at any time. Nothing happens unless you press a button.",
] as const;

/** Shown until the seeker agrees. Nothing else in the helper works before that. */
export function ConsentScreen({ consent, renewal = false }: { consent: AiConsent; renewal?: boolean }) {
  const agree = useAgree();
  const [ticked, setTicked] = useState(false);
  const [asked, setAsked] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const showError = asked && !ticked;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-display font-semibold">{renewal ? "The wording has changed" : "Before you use the CV helper"}</h1>
        <p className="text-ink-soft">
          {renewal
            ? "Please read the new wording and agree again. Your CV tools keep working in the meantime."
            : "Please read this. It takes a minute, and you stay in charge."}
        </p>
      </header>

      <section aria-labelledby="plain-title" className="flex flex-col gap-3 rounded-card-lg border border-card-edge bg-card-warm p-6 shadow-card-soft">
        <h2 id="plain-title" className="text-headline font-bold">
          In plain words
        </h2>
        <ul className="flex list-disc flex-col gap-2 pl-5">
          {PLAIN.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="wording-title" className="flex flex-col gap-3 rounded-card-lg border border-card-edge bg-card-warm p-6 shadow-card-soft">
        <h2 id="wording-title" className="text-headline font-bold">
          The full wording
        </h2>
        <p className="whitespace-pre-line text-ink [overflow-wrap:anywhere]">{consent.text}</p>
        <p className="text-small text-ink-soft">Version {consent.current_version}</p>
      </section>

      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          setAsked(true);
          if (!ticked) {
            box.current?.focus();
            return;
          }
          agree.mutate();
        }}
        className="flex flex-col gap-4"
      >
        <div className="flex flex-col gap-1.5">
          <label className="flex min-h-touch items-start gap-3">
            <input
              ref={box}
              type="checkbox"
              checked={ticked}
              onChange={(event) => setTicked(event.target.checked)}
              aria-describedby={showError ? "agree-error" : undefined}
              aria-invalid={showError || undefined}
              className="mt-1 size-6 shrink-0 accent-[var(--color-accent)]"
            />
            <span>I have read this and I agree to the CV helper terms.</span>
          </label>
          {showError ? (
            <p id="agree-error" className="text-small text-danger">
              Tick the box if you agree. If you do not, you can leave this page and nothing changes.
            </p>
          ) : null}
        </div>
        {agree.isError ? (
          <p role="alert" className="text-danger">
            We couldn’t save your answer. Please try again.
          </p>
        ) : null}
        <div>
          <Button type="submit" size="lg" loading={agree.isPending}>
            Agree and continue
          </Button>
        </div>
      </form>
    </div>
  );
}

/** The helper is switched off, or this month's budget is used up. */
export function NotAvailable({ onCheck, checking }: { onCheck: () => void; checking: boolean }) {
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <h1 className="text-display font-semibold">CV helper</h1>
      <section role="status" aria-labelledby="na-title" className="flex flex-col gap-3 rounded-card-lg border border-card-edge bg-card-warm p-6 shadow-card-soft">
        <h2 id="na-title" className="text-headline font-bold">
          The CV helper isn’t available right now
        </h2>
        <p className="text-ink-soft">Please try again later. Your profile and your uploaded CV are not affected.</p>
        <Button variant="secondary" className="self-start" loading={checking} onClick={onCheck}>
          Check again
        </Button>
      </section>
    </div>
  );
}
