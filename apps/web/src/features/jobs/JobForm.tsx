"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import type { FieldPath } from "react-hook-form";
import { Button, buttonClass } from "@/components/ui/Button";
import { TextAreaField } from "@/components/ui/TextAreaField";
import { TextField } from "@/components/ui/TextField";
import { useToast } from "@/components/ui/Toast";
import { useUnsavedChanges } from "@/features/profile/useUnsavedChanges";
import { api, ApiError, JOB_LIMITS } from "@/lib/api";
import type { Job } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { DraftWithAi } from "./DraftWithAi";
import { describeActionError } from "./messages";
import type { ActionKind } from "./messages";
import { EMPTY_JOB, fromJob, gapsIn, hasPlaceholder, jobSchema, toInput } from "./schema";
import type { JobFormValues } from "./schema";
import { StatusBadge } from "./StatusBadge";
import { useJobActions } from "./useJobs";

const card = "rounded-card-lg border border-card-edge bg-card-warm p-6 shadow-card-soft";
const flagged = "ring-2 ring-attention";
const NEEDS = "Needs your detail: replace “[add detail]” with the real thing, or take the line out.";

/** Server field names to the form's own. `skills` stays as a whole-list message. */
const SERVER_FIELDS: Record<string, FieldPath<JobFormValues>> = {
  title: "title",
  description: "description",
  location: "location",
  min_experience_years: "years",
  salary_max: "salary",
  skills: "skills",
};

type Confirm = "publish" | "close" | null;

const dangerButton =
  "press inline-flex min-h-control items-center justify-center rounded-pill border-2 border-danger px-6 font-medium text-danger transition-colors duration-(--motion-duration) ease-press hover:bg-danger-tint disabled:cursor-not-allowed disabled:opacity-60";

/**
 * The create and edit form. A new or draft job can be saved as a draft or published. A published job can
 * be saved or closed. A closed job is read only. Publishing and closing ask first, in place. A job that
 * still has "[add detail]" in its title, description or place cannot be published (or saved while
 * published), whatever the server would say, because the employer is the one who knows the detail.
 */
export function JobForm({ job }: { job: Job | null }) {
  const router = useRouter();
  const toast = useToast();
  const actions = useJobActions();
  const [current, setCurrent] = useState<Job | null>(job);
  const [message, setMessage] = useState<{ text: string; tone: "error" | "info" } | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [aiUsed, setAiUsed] = useState(false);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const publishButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);

  const status = current?.status ?? "draft";
  const closed = status === "closed";

  const form = useForm<JobFormValues>({
    resolver: zodResolver(jobSchema),
    defaultValues: job ? fromJob(job) : EMPTY_JOB,
  });
  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    setFocus,
    getValues,
    formState: { errors, isDirty },
  } = form;
  const skills = useFieldArray({ control, name: "skills" });
  const values = useWatch({ control }) as JobFormValues;
  const gaps = gapsIn({ title: values.title ?? "", location: values.location ?? "", description: values.description ?? "" });
  const blocked = gaps.length > 0;

  useUnsavedChanges(isDirty && !closed);

  // Focus goes into the confirm step when it opens, and back to the button that opened it when it closes.
  useEffect(() => {
    if (confirm) confirmButton.current?.focus();
  }, [confirm]);

  function cancelConfirm() {
    const which = confirm;
    setConfirm(null);
    requestAnimationFrame(() => (which === "close" ? closeButton : publishButton).current?.focus());
  }

  function showFailure(error: unknown, action: ActionKind, id: string | undefined = current?.id) {
    if (error instanceof ApiError && error.status === 422) {
      let placed = 0;
      let first: FieldPath<JobFormValues> | null = null;
      for (const [field, text] of Object.entries(error.fields)) {
        const name = SERVER_FIELDS[field];
        if (!name) continue;
        setError(name, { type: "server", message: text });
        first ??= name;
        placed += 1;
      }
      setMessage({ text: placed > 0 ? "The job could not be saved yet. Please check the highlighted fields." : error.message, tone: "error" });
      if (first) window.setTimeout(() => setFocus(first), 0);
      return;
    }
    const { text, stale } = describeActionError(error, action);
    setMessage({ text, tone: "error" });
    if (stale && id) {
      // Read the job again so the buttons match what it is now. What was typed stays in the form.
      api.getJob(id).then(
        (fresh) => setCurrent(fresh),
        () => undefined,
      );
    }
  }

  /** Create or replace. Returns the saved job, or null after showing why not. */
  async function persist(formValues: JobFormValues, action: ActionKind): Promise<Job | null> {
    try {
      const input = toInput(formValues);
      const saved = current ? await actions.update.mutateAsync({ id: current.id, input }) : await actions.create.mutateAsync(input);
      setCurrent(saved);
      reset(fromJob(saved));
      if (!current) window.history.replaceState(null, "", `/employer/jobs/${saved.id}`);
      return saved;
    } catch (error) {
      showFailure(error, action);
      return null;
    }
  }

  async function onSave(formValues: JobFormValues) {
    setMessage(null);
    if (status === "open" && blocked) return onHold();
    setBusy(true);
    const saved = await persist(formValues, "save");
    setBusy(false);
    if (saved) toast.show(status === "open" ? "Changes saved." : "Draft saved.", "success");
  }

  /** Publish was pressed: check what we can, then ask. */
  function onPublish(formValues: JobFormValues) {
    setMessage(null);
    setTried(true);
    if (blocked) return onHold();
    if (!formValues.description.trim()) {
      setError("description", { type: "required", message: "Add a description before publishing." });
      setFocus("description");
      return;
    }
    setConfirm("publish");
  }

  function onHold() {
    const first = gaps[0];
    if (first) setFocus(first.field);
  }

  async function runConfirmed() {
    const which = confirm;
    if (!which) return;
    setMessage(null);
    setBusy(true);
    try {
      if (which === "publish") {
        const saved = await persist(getValues(), "publish");
        if (!saved) return setConfirm(null);
        try {
          const published = await actions.publish.mutateAsync(saved.id);
          setCurrent(published);
          toast.show("Job published. Job seekers can see it now.", "success");
          router.push("/employer/jobs");
        } catch (error) {
          setConfirm(null);
          showFailure(error, "publish", saved.id);
        }
      } else if (current) {
        try {
          const closedJob = await actions.close.mutateAsync(current.id);
          setCurrent(closedJob);
          setConfirm(null);
          toast.show("Job closed.", "success");
        } catch (error) {
          setConfirm(null);
          showFailure(error, "close");
        }
      }
    } finally {
      setBusy(false);
    }
  }

  const flag = (text: string | undefined) => (hasPlaceholder(text) ? flagged : "");
  const need = (text: string | undefined) => (hasPlaceholder(text) ? NEEDS : undefined);
  const descriptionLength = (values.description ?? "").length;
  const hasContent = Boolean((values.title ?? "").trim() || (values.description ?? "").trim());

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Link href="/employer/jobs" className="press -ml-3 inline-flex min-h-touch items-center self-start rounded-pill px-3 font-semibold text-accent hover:bg-accent-tint">
          ← Jobs
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-display font-semibold">{current ? (closed ? "Closed job" : "Edit job") : "New job"}</h1>
          {current ? <StatusBadge status={status} /> : null}
        </div>
        {current ? (
          <p className="text-small text-ink-soft">
            Created {formatDate(current.created_at)}
            {current.updated_at !== current.created_at ? ` · Changed ${formatDate(current.updated_at)}` : ""}
          </p>
        ) : (
          <p className="text-ink-soft">Write the job yourself, or let the helper draft it from a few notes. Nothing is visible to job seekers until you publish.</p>
        )}
        {current && status !== "draft" ? (
          <Link href={`/employer/jobs/${encodeURIComponent(current.id)}/applicants`} className={buttonClass("secondary", "min-h-touch self-start")}>
            Applicants ({current.applicant_count})
          </Link>
        ) : null}
      </div>

      {closed ? (
        <p role="status" className="rounded-card-lg border border-card-edge bg-hairline p-5">
          This job is closed, so it can’t be changed. To hire for the same role again, write a new job.
        </p>
      ) : (
        <DraftWithAi
          replaces={hasContent}
          onDraft={(next) => {
            // Fill the form as if typed: it counts as changed (leaving warns) and old errors go.
            form.clearErrors();
            for (const key of ["title", "location", "years", "salary", "description"] as const) form.setValue(key, next[key], { shouldDirty: true });
            skills.replace(next.skills);
            setAiUsed(true);
            setTried(false);
            setMessage(null);
          }}
          initial={{ location: values.location && !hasPlaceholder(values.location) ? values.location : "" }}
        />
      )}

      {blocked && !closed ? (
        <section role="status" aria-labelledby="gaps-title" className="flex flex-col gap-3 rounded-card-lg border-2 border-attention bg-attention-tint p-5">
          <h2 id="gaps-title" className="text-headline font-bold text-attention">
            {gaps.length} {gaps.length === 1 ? "place needs" : "places need"} your detail
          </h2>
          <p>
            {aiUsed ? "We only use what you told us, so where we did not know something it says “[add detail]”. " : "Some text still says “[add detail]”. "}
            Fill these in before you publish. You can save a draft in the meantime.
          </p>
          <ul className="flex flex-wrap gap-2">
            {gaps.map((gap) => (
              <li key={gap.field}>
                <button type="button" onClick={() => setFocus(gap.field)} className="press min-h-touch rounded-pill bg-surface px-4 font-semibold text-attention underline">
                  {gap.label}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {message ? (
        <p role="alert" className={`rounded-card-lg border-2 p-5 [overflow-wrap:anywhere] ${message.tone === "error" ? "border-danger bg-danger-tint text-danger" : "border-card-edge bg-accent-tint"}`}>
          {message.text}
        </p>
      ) : null}

      <form noValidate onSubmit={(event) => event.preventDefault()} className="flex flex-col gap-6">
        <fieldset disabled={closed} className="m-0 flex min-w-0 flex-col gap-6 border-0 p-0">
          <legend className="sr-only">Job details</legend>
          <section aria-labelledby="job-basics" className={`${card} flex flex-col gap-5`}>
            <h2 id="job-basics" className="text-headline font-semibold">
              The job
            </h2>
            <TextField label="Job title" className={flag(values.title)} error={errors.title?.message} hint={need(values.title)} {...register("title")} />
            <TextField
              label="Place"
              autoComplete="off"
              className={flag(values.location)}
              error={errors.location?.message}
              hint={need(values.location) ?? "Town or area. Optional."}
              {...register("location")}
            />
            <TextAreaField
              label="Description"
              rows={10}
              className={flag(values.description)}
              error={errors.description?.message}
              hint={need(values.description) ?? `What the person will do and what you are looking for. Up to ${JOB_LIMITS.description.toLocaleString("en-US")} characters (${descriptionLength.toLocaleString("en-US")} used). Needed to publish.`}
              {...register("description")}
            />
          </section>

          <section aria-labelledby="job-needs" className={`${card} flex flex-col gap-5`}>
            <h2 id="job-needs" className="text-headline font-semibold">
              What you ask for and offer
            </h2>
            <TextField
              label="Years of experience, at least"
              inputMode="decimal"
              placeholder="For example: 2"
              hint="Leave empty for none."
              error={errors.years?.message}
              {...register("years")}
            />
            <TextField
              label="Most you can pay a month (KES)"
              inputMode="numeric"
              placeholder="For example: 60000"
              hint="Leave empty if you would rather not say."
              error={errors.salary?.message}
              {...register("salary")}
            />
          </section>

          <section aria-labelledby="job-skills" className={`${card} flex flex-col gap-4`}>
            <div className="flex flex-col gap-1">
              <h2 id="job-skills" className="text-headline font-semibold">
                Skills
              </h2>
              <p className="text-small text-ink-soft">Up to {JOB_LIMITS.skills}. Candidates are matched on these. Years are how long they should have used the skill (empty means no minimum).</p>
            </div>
            {skills.fields.length === 0 ? <p className="text-ink-soft">No skills added.</p> : null}
            {skills.fields.map((field, i) => {
              const e = errors.skills?.[i];
              return (
                <div key={field.id} className="grid grid-cols-[1fr_6.5rem] items-start gap-3">
                  <TextField label={`Skill ${i + 1}`} autoComplete="off" error={e?.name?.message} {...register(`skills.${i}.name`)} />
                  <TextField label="Years" inputMode="decimal" error={e?.years?.message ? "Enter years" : undefined} {...register(`skills.${i}.years`)} />
                  {e?.years?.message ? <p className="col-span-2 -mt-1 text-small text-danger">{e.years.message}</p> : null}
                  <Button variant="quiet" className="col-span-2 justify-self-start" aria-label={`Remove skill ${i + 1}`} onClick={() => skills.remove(i)}>
                    Remove skill {i + 1}
                  </Button>
                </div>
              );
            })}
            {typeof errors.skills?.message === "string" ? <p className="text-small text-danger">{errors.skills.message}</p> : null}
            {typeof errors.skills?.root?.message === "string" ? <p className="text-small text-danger">{errors.skills.root.message}</p> : null}
            <Button
              variant="secondary"
              className="self-start"
              disabled={skills.fields.length >= JOB_LIMITS.skills}
              onClick={() => {
                skills.append({ name: "", years: "" });
                requestAnimationFrame(() => setFocus(`skills.${skills.fields.length}.name` as FieldPath<JobFormValues>));
              }}
            >
              Add a skill
            </Button>
          </section>
        </fieldset>

        {closed ? null : confirm ? (
          <section
            role="group"
            aria-labelledby="confirm-title"
            onKeyDown={(event) => {
              if (event.key === "Escape") cancelConfirm();
            }}
            className="rise-in flex flex-col gap-3 rounded-card-lg border-2 border-accent bg-card-warm p-6"
          >
            <h2 id="confirm-title" className="text-headline font-bold">
              {confirm === "publish" ? "Publish this job?" : "Close this job?"}
            </h2>
            <p>
              {confirm === "publish"
                ? "Job seekers will be able to see it and apply. You can still edit it after, and close it when you have found someone."
                : "Job seekers will no longer see it or be able to apply. A closed job can’t be opened again or changed. Its applicants stay on record."}
            </p>
            <div className="flex flex-wrap gap-3">
              <Button ref={confirmButton} size="lg" loading={busy} onClick={() => void runConfirmed()} className={confirm === "close" ? "bg-danger text-on-accent hover:bg-danger" : ""}>
                {confirm === "publish" ? "Yes, publish" : "Yes, close it"}
              </Button>
              <Button variant="quiet" onClick={cancelConfirm}>
                Cancel
              </Button>
            </div>
          </section>
        ) : (
          <div className="sticky bottom-(--shell-tabbar) -mx-4 flex flex-col gap-2 border-t border-hairline bg-surface px-4 py-3 lg:bottom-0">
            {blocked && tried ? <p className="text-small text-attention">Publishing is on hold until the highlighted places have your detail.</p> : null}
            <div className="flex flex-wrap items-center gap-3">
              {status === "open" ? (
                <>
                  <Button loading={busy} aria-disabled={blocked || undefined} onClick={() => void handleSubmit(onSave)()}>
                    Save changes
                  </Button>
                  <button ref={closeButton} type="button" className={dangerButton} onClick={() => setConfirm("close")}>
                    Close job
                  </button>
                </>
              ) : (
                <>
                  <Button variant="secondary" loading={busy} onClick={() => void handleSubmit(onSave)()}>
                    Save draft
                  </Button>
                  <Button ref={publishButton} aria-disabled={blocked || undefined} onClick={() => void handleSubmit(onPublish)()}>
                    Publish
                  </Button>
                </>
              )}
              <p className="text-small text-ink-soft" aria-live="polite">
                {isDirty ? "You have unsaved changes." : current ? "All changes saved." : ""}
              </p>
            </div>
          </div>
        )}
      </form>
    </div>
  );
}
