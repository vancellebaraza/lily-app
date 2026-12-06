"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { TextAreaField } from "@/components/ui/TextAreaField";
import { useToast } from "@/components/ui/Toast";
import { ApiError, REASON_MAX } from "@/lib/api";
import type { Approval } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { EmployerSummary } from "./EmployerSummary";
import { StatusBadge } from "./StatusBadge";
import { companyName, useDecision } from "./useAdmin";

const NOT_GIVEN = "Not provided";

/** 254722000021 -> +254 722 000 021. Anything unexpected is shown as it came. */
export function showPhone(phone: string): string {
  const m = phone.match(/^254(\d{3})(\d{3})(\d{3})$/);
  return m ? `+254 ${m[1]} ${m[2]} ${m[3]}` : phone;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5 py-3 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-4">
      <dt className="text-small font-semibold text-ink-soft">{label}</dt>
      <dd dir="auto" className="min-w-0 [overflow-wrap:anywhere]">
        {children}
      </dd>
    </div>
  );
}

const text = (value: string) => (value.trim() ? value : <span className="text-ink-soft">{NOT_GIVEN}</span>);

const isWebAddress = (value: string) => /^https?:\/\/\S+$/i.test(value);

const dangerButton =
  "press inline-flex min-h-control items-center justify-center rounded-pill border-2 border-danger px-6 font-medium text-danger transition-colors duration-(--motion-duration) ease-press hover:bg-danger-tint disabled:cursor-not-allowed disabled:opacity-60";

type Mode = "idle" | "approve" | "reject";

/**
 * The decision controls. Approve asks "are you sure" in place (one extra click, no dialog to trap
 * focus). Reject asks for the reason first, which is required. Focus goes into whatever opens and comes
 * back to the button that opened it when it is cancelled. Escape cancels. A failed call shows its
 * message here, next to the buttons, and keeps what was typed.
 */
function Actions({ approval, onDone }: { approval: Approval; onDone: (updated: Approval) => void }) {
  const [mode, setMode] = useState<Mode>("idle");
  const [reason, setReason] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [failure, setFailure] = useState("");
  const decision = useDecision();
  const toast = useToast();

  const approveButton = useRef<HTMLButtonElement>(null);
  const rejectButton = useRef<HTMLButtonElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const reasonBox = useRef<HTMLTextAreaElement>(null);

  const canApprove = approval.status !== "approved";
  const canReject = approval.status !== "rejected";
  const name = companyName(approval);

  // Focus moves into what just opened. Only when the person opened it, never on the first paint.
  useEffect(() => {
    if (mode === "approve") confirmButton.current?.focus();
    if (mode === "reject") reasonBox.current?.focus();
  }, [mode]);

  function close(returnTo: "approve" | "reject") {
    setMode("idle");
    setFieldError("");
    setFailure("");
    requestAnimationFrame(() => (returnTo === "approve" ? approveButton : rejectButton).current?.focus());
  }

  async function run(to: "approved" | "rejected", note?: string) {
    setFailure("");
    try {
      const updated = await decision.mutateAsync({ userId: approval.user_id, to, reason: note });
      toast.show(to === "approved" ? `${name} was approved.` : `${name} was rejected.`, "success");
      onDone(updated);
    } catch (error) {
      if (error instanceof ApiError && error.fields.reason) setFieldError(error.fields.reason);
      else if (error instanceof ApiError && (error.status === 404 || error.status === 409)) {
        // Somebody else got there first. The lists are read again, and this employer may leave the one
        // on screen, taking these controls with it, so the message goes in a toast that stays.
        toast.show(error.message, "error");
      } else setFailure(error instanceof ApiError ? error.message : "That did not work. Please try again.");
    }
  }

  function submitReject(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = reason.trim();
    if (!trimmed) {
      setFieldError("Give a reason before rejecting.");
      reasonBox.current?.focus();
      return;
    }
    setFieldError("");
    void run("rejected", trimmed);
  }

  function onEscape(event: React.KeyboardEvent, returnTo: "approve" | "reject") {
    if (event.key === "Escape" && !decision.isPending) {
      event.stopPropagation();
      close(returnTo);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {mode === "idle" ? (
        <div className="flex flex-wrap gap-3">
          {canApprove ? (
            <Button ref={approveButton} onClick={() => setMode("approve")}>
              {approval.status === "rejected" ? "Approve instead…" : "Approve…"}
            </Button>
          ) : null}
          {canReject ? (
            <button ref={rejectButton} type="button" className={dangerButton} onClick={() => setMode("reject")}>
              {approval.status === "approved" ? "Reject instead…" : "Reject…"}
            </button>
          ) : null}
        </div>
      ) : null}

      {mode === "approve" ? (
        <div role="group" aria-labelledby="confirm-title" onKeyDown={(event) => onEscape(event, "approve")} className="rise-in flex flex-col gap-3 rounded-card-lg border border-card-edge bg-admin-accent-tint p-4">
          <h3 id="confirm-title" className="text-lead font-semibold">
            Approve {name}?
          </h3>
          <p className="text-ink-soft">They will be able to post jobs and search for candidates straight away.</p>
          <div className="flex flex-wrap gap-3">
            <Button ref={confirmButton} loading={decision.isPending} onClick={() => void run("approved")}>
              Yes, approve
            </Button>
            <Button variant="quiet" disabled={decision.isPending} onClick={() => close("approve")}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {mode === "reject" ? (
        <form
          aria-labelledby="reject-title"
          noValidate
          onSubmit={submitReject}
          onKeyDown={(event) => onEscape(event, "reject")}
          className="rise-in flex flex-col gap-3 rounded-card-lg border border-danger/30 bg-danger-tint p-4"
        >
          <h3 id="reject-title" className="text-lead font-semibold">
            Reject {name}?
          </h3>
          <TextAreaField
            ref={reasonBox}
            label="Reason for rejecting"
            hint={`Required. Saved with the decision and shown here to admins. ${reason.length} of ${REASON_MAX} characters.`}
            error={fieldError}
            value={reason}
            maxLength={REASON_MAX}
            rows={3}
            onChange={(event) => {
              setReason(event.target.value);
              if (fieldError) setFieldError("");
            }}
          />
          <div className="flex flex-wrap gap-3">
            <button type="submit" disabled={decision.isPending} aria-busy={decision.isPending || undefined} className={`${dangerButton} bg-danger text-on-accent hover:bg-danger`}>
              {decision.isPending ? "Please wait…" : "Reject employer"}
            </button>
            <Button variant="quiet" disabled={decision.isPending} onClick={() => close("reject")}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}

      {failure ? (
        <p role="alert" className="rounded-control bg-danger-tint px-4 py-3 text-small text-danger">
          {failure}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The company behind one approval, so the admin can decide without leaving the screen: who signed up,
 * how to reach them, what they wrote about the company, and (for a decided one) what was decided and why.
 */
export function ApprovalDetail({
  approval,
  focusHeading,
  onDone,
}: {
  approval: Approval;
  /** Move focus to the heading when this opens, so a screen reader says where it landed. */
  focusHeading: boolean;
  onDone: (updated: Approval) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusHeading) heading.current?.focus();
  }, [focusHeading, approval.user_id]);

  const { company } = approval;
  return (
    <article aria-labelledby="detail-title" className="flex flex-col gap-5 rounded-card-lg border border-card-edge bg-surface p-5 sm:p-6">
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 id="detail-title" ref={heading} tabIndex={-1} dir="auto" className="min-w-0 text-headline font-semibold [overflow-wrap:anywhere] outline-none">
            {companyName(approval)}
          </h2>
          <StatusBadge status={approval.status} />
        </div>
        <p className="text-ink-soft">Signed up on {formatDate(approval.created_at)}</p>
      </header>

      <Actions key={`${approval.user_id}-${approval.status}`} approval={approval} onDone={onDone} />

      {approval.status !== "pending" ? (
        <section aria-labelledby="decision-title" className="rounded-card-lg bg-canvas p-4">
          <h3 id="decision-title" className="text-small font-semibold text-ink-soft">
            {approval.status === "approved" ? "Approved" : "Rejected"} on {formatDate(approval.decided_at) || "an earlier date"}
          </h3>
          <p dir="auto" className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
            {approval.reason ?? <span className="text-ink-soft">No reason was written.</span>}
          </p>
        </section>
      ) : null}

      <section aria-labelledby="contact-title">
        <h3 id="contact-title" className="text-small font-semibold tracking-wider text-ink-soft uppercase">
          Contact person
        </h3>
        <dl className="divide-y divide-hairline">
          <Row label="Name">{approval.full_name}</Row>
          <Row label="Email">
            <a href={`mailto:${approval.email}`} className="text-accent underline underline-offset-2">
              {approval.email}
            </a>
          </Row>
          <Row label="Phone">
            <a href={`tel:+${approval.phone}`} className="text-accent underline underline-offset-2">
              {showPhone(approval.phone)}
            </a>
          </Row>
        </dl>
      </section>

      <section aria-labelledby="company-title">
        <h3 id="company-title" className="text-small font-semibold tracking-wider text-ink-soft uppercase">
          Company
        </h3>
        <dl className="divide-y divide-hairline">
          <Row label="Name">{text(company.company_name)}</Row>
          <Row label="Industry">{text(company.industry)}</Row>
          <Row label="Size">{text(company.size)}</Row>
          <Row label="Location">{text(company.location)}</Row>
          <Row label="Website">
            {isWebAddress(company.website) ? (
              <a href={company.website} target="_blank" rel="noopener noreferrer nofollow" className="text-accent underline underline-offset-2">
                {company.website}
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            ) : (
              text(company.website)
            )}
          </Row>
          <Row label="About">
            {company.description.trim() ? <span className="whitespace-pre-wrap">{company.description}</span> : text("")}
          </Row>
        </dl>
      </section>

      {/* Advice only. It is given the employer's id and nothing else, and cannot reach the decision above. */}
      <EmployerSummary key={approval.user_id} employerId={approval.user_id} />
    </article>
  );
}
