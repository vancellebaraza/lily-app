"use client";

import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/Button";
import { MailIcon, PhoneIcon } from "@/components/ui/icons";
import type { CandidateContact } from "@/lib/api";
import { readFailure } from "./useTalent";
import { showPhone } from "./UnlockFlow";

/** The only place an email or phone number is shown. It is only mounted for an unlocked candidate. */
export function ContactCard({
  contact,
  loading,
  error,
  onRetry,
  focusOnShow,
}: {
  contact: CandidateContact | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  focusOnShow: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusOnShow) heading.current?.focus();
  }, [focusOnShow]);

  return (
    <section aria-labelledby="contact-title" className="flex flex-col gap-4 rounded-card-lg border border-card-edge bg-card-warm p-6 shadow-card-soft">
      <h2 id="contact-title" ref={heading} tabIndex={-1} className="text-headline font-bold outline-none">
        Contact details
      </h2>
      {loading ? (
        <div role="status" aria-label="Loading contact details" className="flex flex-col gap-2">
          <div aria-hidden="true" className="shell-skeleton h-6 w-64 max-w-full rounded bg-hairline" />
          <div aria-hidden="true" className="shell-skeleton h-6 w-48 max-w-full rounded bg-hairline" />
        </div>
      ) : error ? (
        <div role="alert" className="flex flex-col gap-3">
          <p className="text-danger">{readFailure(error, "the contact details")}</p>
          <Button className="self-start" variant="secondary" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : contact ? (
        <ul className="flex flex-col gap-1">
          <li>
            <a href={`mailto:${contact.email}`} className="press inline-flex min-h-touch items-center gap-3 font-semibold text-accent [overflow-wrap:anywhere] hover:underline">
              <MailIcon width={20} height={20} aria-hidden="true" />
              {contact.email}
            </a>
          </li>
          <li>
            <a href={`tel:+${contact.phone.replace(/^\+/, "")}`} className="press inline-flex min-h-touch items-center gap-3 font-semibold tabular-nums text-accent hover:underline">
              <PhoneIcon width={20} height={20} aria-hidden="true" />
              {showPhone(contact.phone)}
            </a>
          </li>
        </ul>
      ) : null}
    </section>
  );
}
