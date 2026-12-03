"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import type { FieldPath } from "react-hook-form";
import { Button, buttonClass } from "@/components/ui/Button";
import { TextAreaField } from "@/components/ui/TextAreaField";
import { TextField } from "@/components/ui/TextField";
import { useToast } from "@/components/ui/Toast";
import { PROFILE_QUERY_KEY, useProfile } from "@/features/profile/useProfile";
import { api, ApiError } from "@/lib/api";
import type { AiCv, SeekerProfile } from "@/lib/api";
import "./cvhelper.css";
import { draftSchema, fromAi, gapsIn, hasPlaceholder, toProfileInput } from "./draft";
import type { DraftValues } from "./draft";

const flagged = "ring-2 ring-attention";
const NEEDS = "Needs your detail: replace “[add detail]” with the real thing, or take the line out.";

const FIELD_PATH = /^(summary|experience\.\d+\.(title|company|start|end|description)|education\.\d+\.(school|qualification|start|end)|skills\.\d+\.(name|years))$/;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthYear = (iso: string) => (iso ? `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}` : "");
const range = (start: string, end: string, text: string) => (start ? `${monthYear(start)} to ${end ? monthYear(end) : "Present"}` : text);

/** What a printed or saved-as-PDF copy shows: the name and contact from the account, then the edited text. */
function Printable({ cv, values }: { cv: AiCv; values: DraftValues }) {
  const contact = [cv.contact.email, cv.contact.phone].filter(Boolean).join("  ·  ");
  return (
    <div className="ai-printable" data-testid="printable-cv">
      <h1>{cv.name}</h1>
      {contact ? <p>{contact}</p> : null}
      {values.summary.trim() ? (
        <section>
          <h2>Summary</h2>
          <p>{values.summary}</p>
        </section>
      ) : null}
      {values.experience.length > 0 ? (
        <section>
          <h2>Experience</h2>
          {values.experience.map((job, i) => (
            <div key={i} style={{ marginBottom: "8pt" }}>
              <p style={{ margin: 0 }}>
                <strong>{job.title}</strong>, {job.company}
                {range(job.start, job.end, job.datesText) ? ` (${range(job.start, job.end, job.datesText)})` : ""}
              </p>
              <ul>
                {job.description
                  .split("\n")
                  .map((line) => line.trim())
                  .filter(Boolean)
                  .map((line, n) => (
                    <li key={n}>{line}</li>
                  ))}
              </ul>
            </div>
          ))}
        </section>
      ) : null}
      {values.education.length > 0 ? (
        <section>
          <h2>Education</h2>
          {values.education.map((row, i) => (
            <p key={i} style={{ margin: "0 0 4pt" }}>
              <strong>{row.qualification}</strong>, {row.school}
              {range(row.start, row.end, row.datesText) ? ` (${range(row.start, row.end, row.datesText)})` : ""}
            </p>
          ))}
        </section>
      ) : null}
      {values.skills.length > 0 ? (
        <section>
          <h2>Skills</h2>
          <p>{values.skills.map((s) => s.name).join(", ")}</p>
        </section>
      ) : null}
    </div>
  );
}

function Section({ id, title, hint, children }: { id: string; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4 rounded-card-lg border border-card-edge bg-card-warm p-6 shadow-card-soft">
      <div className="flex flex-col gap-1">
        <h2 id={id} className="text-headline font-bold">
          {title}
        </h2>
        {hint ? <p className="text-small text-ink-soft">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}

/**
 * The result of "Improve my CV" and "Write my CV": the sections shown clearly and editable. Nothing here
 * is saved until the seeker presses Apply, and Apply stays blocked while any "[add detail]" is left,
 * because the helper must never make up facts and the seeker is the one who knows them.
 */
export function ResultView({ cv, onRestart }: { cv: AiCv; onRestart: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const profile = useProfile();
  const initial = useMemo(() => fromAi(cv, profile.data), [cv, profile.data]);
  const [confirming, setConfirming] = useState(false);
  const [applied, setApplied] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [tried, setTried] = useState(false);

  const form = useForm<DraftValues>({ resolver: zodResolver(draftSchema), defaultValues: initial });
  const { register, control, handleSubmit, setError, setFocus, formState: { errors } } = form;
  const jobs = useFieldArray({ control, name: "experience" });
  const schools = useFieldArray({ control, name: "education" });
  const skills = useFieldArray({ control, name: "skills" });
  const values = useWatch({ control }) as DraftValues;
  const gaps = gapsIn(values);

  const save = useMutation({
    mutationFn: (input: ReturnType<typeof toProfileInput>) => api.saveSeekerProfile(input),
    onSuccess: (saved: SeekerProfile) => {
      client.setQueryData(PROFILE_QUERY_KEY, saved);
      setConfirming(false);
      setApplied(true);
      setBanner(null);
      toast.show("Your profile now has this CV.", "success");
    },
    onError: (error) => {
      setConfirming(false);
      if (error instanceof ApiError && error.status === 422) {
        let contact = false;
        for (const [field, message] of Object.entries(error.fields)) {
          if (!FIELD_PATH.test(field)) continue;
          if (message.startsWith("This looks like it contains")) contact = true;
          setError(field as FieldPath<DraftValues>, { type: "server", message });
        }
        setBanner(
          contact
            ? "Your profile can’t hold phone numbers, email addresses, links or social media handles in its text. Employers get your contact details from Apptitude after they unlock your profile. Please take them out of the highlighted places and apply again."
            : "Your profile couldn’t take this yet. Please check the highlighted places and apply again.",
        );
        const first = Object.keys(error.fields).find((f) => FIELD_PATH.test(f));
        if (first) window.setTimeout(() => setFocus(first as FieldPath<DraftValues>), 0);
        return;
      }
      setBanner("We couldn’t save to your profile. Nothing was changed. Please try again.");
    },
  });

  function onApply() {
    setTried(true);
    setBanner(null);
    if (gaps.length > 0) {
      setFocus(gaps[0].path as FieldPath<DraftValues>);
      return;
    }
    void handleSubmit(() => setConfirming(true))();
  }

  const blocked = gaps.length > 0;
  const flag = (text: string | undefined) => (hasPlaceholder(text) ? flagged : "");
  const need = (text: string | undefined) => (hasPlaceholder(text) ? NEEDS : undefined);

  return (
    <>
      <div className="ai-screen flex max-w-3xl flex-col gap-6">
        <header className="flex flex-col gap-2">
          <h1 className="text-display font-semibold">Your CV, ready to check</h1>
          <p className="rounded-control bg-accent-tint px-4 py-3 font-semibold text-accent-strong">Check every detail before you use it.</p>
          <p className="text-ink-soft">
            Edit anything below. Nothing is saved until you press Apply. {cv.usage.remaining} of {cv.usage.limit_per_month} left this month.
          </p>
        </header>

        {blocked ? (
          <section role="status" aria-labelledby="gaps-title" className="flex flex-col gap-3 rounded-card-lg border-2 border-attention bg-attention-tint p-5">
            <h2 id="gaps-title" className="text-headline font-bold text-attention">
              {gaps.length} {gaps.length === 1 ? "place needs" : "places need"} your detail
            </h2>
            <p>
              We only use what you told us, so where we did not know something it says “[add detail]”. Fill these in before you apply.
            </p>
            <ul className="flex flex-wrap gap-2">
              {gaps.map((gap) => (
                <li key={gap.path}>
                  <button
                    type="button"
                    onClick={() => setFocus(gap.path as FieldPath<DraftValues>)}
                    className="press min-h-touch rounded-pill bg-surface px-4 font-semibold text-attention underline"
                  >
                    {gap.label}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {banner ? (
          <p role="alert" className="rounded-card-lg border-2 border-danger bg-danger-tint p-5 text-danger [overflow-wrap:anywhere]">
            {banner}
          </p>
        ) : null}
        {applied ? (
          <section role="status" aria-labelledby="done-title" className="flex flex-col gap-3 rounded-card-lg border border-card-edge bg-success-tint p-5">
            <h2 id="done-title" className="text-headline font-bold text-success">
              Your profile now has this CV
            </h2>
            <p>The summary, work experience, education and skills on your profile were replaced. Your headline, place, pay and start time stayed as they were.</p>
            <Link href="/seeker/profile" className={buttonClass("primary", "self-start")}>
              View my profile
            </Link>
          </section>
        ) : null}

        <form noValidate onSubmit={(event) => event.preventDefault()} className="flex flex-col gap-6">
          <Section id="r-summary" title="Summary">
            <TextAreaField
              label="Summary"
              rows={5}
              className={flag(values.summary)}
              error={errors.summary?.message}
              hint={need(values.summary)}
              {...register("summary")}
            />
          </Section>

          <Section id="r-exp" title="Work experience" hint="One point per line.">
            {jobs.fields.length === 0 ? <p className="text-ink-soft">No jobs in this CV.</p> : null}
            {jobs.fields.map((field, i) => {
              const row = values.experience[i];
              const e = errors.experience?.[i];
              return (
                <div key={field.id} className="flex flex-col gap-4 rounded-control border border-hairline bg-canvas p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-small font-medium">Job {i + 1}</h3>
                    <Button variant="quiet" aria-label={`Remove job ${i + 1}`} onClick={() => jobs.remove(i)}>
                      Remove
                    </Button>
                  </div>
                  <TextField label="Job title" className={flag(row?.title)} error={e?.title?.message} hint={need(row?.title)} {...register(`experience.${i}.title`)} />
                  <TextField label="Company" className={flag(row?.company)} error={e?.company?.message} hint={need(row?.company)} {...register(`experience.${i}.company`)} />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField
                      label="Started"
                      type="date"
                      error={e?.start?.message}
                      hint={row?.approx ? "The CV only had years. Please check the month." : row?.start ? undefined : `We read “${row?.datesText ?? ""}” and could not tell the date. Please choose it.`}
                      {...register(`experience.${i}.start`)}
                    />
                    <TextField label="Ended (leave empty if you still work here)" type="date" error={e?.end?.message} {...register(`experience.${i}.end`)} />
                  </div>
                  <TextAreaField
                    label="What you did"
                    rows={5}
                    className={flag(row?.description)}
                    error={e?.description?.message}
                    hint={need(row?.description)}
                    {...register(`experience.${i}.description`)}
                  />
                </div>
              );
            })}
            {typeof errors.experience?.message === "string" ? <p className="text-small text-danger">{errors.experience.message}</p> : null}
          </Section>

          <Section id="r-edu" title="Education">
            {schools.fields.length === 0 ? <p className="text-ink-soft">No education in this CV.</p> : null}
            {schools.fields.map((field, i) => {
              const row = values.education[i];
              const e = errors.education?.[i];
              return (
                <div key={field.id} className="flex flex-col gap-4 rounded-control border border-hairline bg-canvas p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-small font-medium">Education {i + 1}</h3>
                    <Button variant="quiet" aria-label={`Remove education ${i + 1}`} onClick={() => schools.remove(i)}>
                      Remove
                    </Button>
                  </div>
                  <TextField label="Qualification" className={flag(row?.qualification)} error={e?.qualification?.message} hint={need(row?.qualification)} {...register(`education.${i}.qualification`)} />
                  <TextField label="School" className={flag(row?.school)} error={e?.school?.message} hint={need(row?.school)} {...register(`education.${i}.school`)} />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField label="Started (optional)" type="date" error={e?.start?.message} hint={row?.approx ? "The CV only had years. Please check the month." : undefined} {...register(`education.${i}.start`)} />
                    <TextField label="Finished (optional)" type="date" error={e?.end?.message} {...register(`education.${i}.end`)} />
                  </div>
                </div>
              );
            })}
          </Section>

          <Section id="r-skills" title="Skills" hint="Say how many years you have used each one. We do not guess this for you.">
            {skills.fields.length === 0 ? <p className="text-ink-soft">No skills in this CV.</p> : null}
            {skills.fields.map((field, i) => {
              const e = errors.skills?.[i];
              return (
                <div key={field.id} className="grid grid-cols-[1fr_6.5rem] items-start gap-3">
                  <TextField label={`Skill ${i + 1}`} className={flag(values.skills[i]?.name)} error={e?.name?.message} {...register(`skills.${i}.name`)} />
                  <TextField label="Years" inputMode="decimal" error={e?.years?.message ? "Enter years" : undefined} {...register(`skills.${i}.years`)} />
                  {e?.years?.message ? <p className="col-span-2 -mt-1 text-small text-danger">{e.years.message}</p> : null}
                  <Button variant="quiet" className="col-span-2 justify-self-start" aria-label={`Remove skill ${i + 1}`} onClick={() => skills.remove(i)}>
                    Remove skill {i + 1}
                  </Button>
                </div>
              );
            })}
            {typeof errors.skills?.message === "string" ? <p className="text-small text-danger">{errors.skills.message}</p> : null}
          </Section>
        </form>

        {confirming ? (
          <section role="group" aria-labelledby="confirm-title" className="rise-in flex flex-col gap-3 rounded-card-lg border-2 border-accent bg-card-warm p-6">
            <h2 id="confirm-title" className="text-headline font-bold">
              Replace these on your profile?
            </h2>
            <p>
              This replaces the summary, {values.experience.length} {values.experience.length === 1 ? "job" : "jobs"}, {values.education.length} education {values.education.length === 1 ? "entry" : "entries"} and {values.skills.length} {values.skills.length === 1 ? "skill" : "skills"} on your profile. Your headline, place, pay and start time stay as they are.
            </p>
            <div className="flex flex-wrap gap-3">
              <Button size="lg" loading={save.isPending} onClick={() => save.mutate(toProfileInput(form.getValues(), profile.data))}>
                Yes, apply
              </Button>
              <Button variant="quiet" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
            </div>
          </section>
        ) : (
          <div className="flex flex-col gap-3">
            {blocked && tried ? (
              <p className="text-small text-attention">Apply is on hold until the highlighted places have your detail.</p>
            ) : null}
            <div className="flex flex-wrap gap-3">
              <Button size="lg" aria-disabled={blocked || profile.isPending || undefined} onClick={onApply}>
                Apply to my profile
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  if (typeof window.print === "function") window.print();
                }}
              >
                Print or save as PDF
              </Button>
              <Button variant="quiet" onClick={onRestart}>
                Start again
              </Button>
            </div>
            <p className="text-small text-ink-soft">To save a PDF, choose “Save as PDF” as the printer. Check every detail before you use it.</p>
          </div>
        )}
      </div>
      <Printable cv={cv} values={values} />
    </>
  );
}
