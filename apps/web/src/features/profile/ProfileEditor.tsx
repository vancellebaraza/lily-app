"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { GlossTile, type TileTone } from "@/components/ui/GlossTile";
import { BriefcaseIcon, CapIcon, CardIcon, CheckIcon, LayersIcon, MapPinIcon, PlusIcon, UserIcon } from "@/components/ui/icons";
import { SelectField } from "@/components/ui/SelectField";
import { TextAreaField } from "@/components/ui/TextAreaField";
import { TextField } from "@/components/ui/TextField";
import { useToast } from "@/components/ui/Toast";
import { showApiError } from "@/features/auth/apiErrors";
import { missingItems } from "@/features/seeker/missing";
import { api } from "@/lib/api";
import { PROFILE_LIMITS, type ProfilePhoto, type SeekerProfile } from "@/lib/api/types";
import { CvCard } from "./CvCard";
import { PhotoEditor } from "./PhotoEditor";
import { profileSchema, toFormValues, toInput, type ProfileFormValues } from "./schema";
import { checkSkillDraft, draftHasText, EMPTY_DRAFT, SkillTags, type SkillDraft } from "./SkillTags";
import { PROFILE_QUERY_KEY } from "./useProfile";
import { useUnsavedChanges } from "./useUnsavedChanges";

const availabilityOptions = [
  { value: "now", label: "Right away" },
  { value: "1_month", label: "In 1 month" },
  { value: "3_months", label: "In 3 months" },
] as const;

const FIELD_KEY = /^(headline|summary|location|expected_salary|availability|(skills|experience|education)\.\d+\.\w+)$/;

/** The warm card used across the seeker area. */
export const cardClass = "rounded-card-lg border border-card-edge bg-card-warm p-5 shadow-card-soft sm:p-6";
const outlinePill =
  "press inline-flex min-h-touch items-center justify-center self-start rounded-pill border border-line px-5 font-semibold transition-colors duration-(--motion-duration) ease-press hover:bg-hairline/60 disabled:cursor-not-allowed disabled:opacity-50";

/** Where each "still to add" item lives on the page, and which field to put the cursor in. */
const TARGETS: Record<string, { section: string; field?: keyof ProfileFormValues }> = {
  headline: { section: "about", field: "headline" },
  summary: { section: "about", field: "summary" },
  location: { section: "location", field: "location" },
  salary: { section: "pay", field: "expected_salary" },
  skills: { section: "skills" },
  experience: { section: "experience" },
  education: { section: "education" },
  cv: { section: "cv" },
};

function reducedMotion() {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function FormCard({
  id,
  title,
  tone,
  icon,
  note,
  i,
  children,
}: {
  id: string;
  title: string;
  tone: TileTone;
  icon: React.ReactNode;
  note?: string;
  i: number;
  children: React.ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} style={{ "--i": i } as React.CSSProperties} className={`shell-rise scroll-mt-6 ${cardClass} flex flex-col gap-5`}>
      <div className="flex items-center gap-3">
        <GlossTile tone={tone} className="size-10 rounded-[0.875rem]">
          {icon}
        </GlossTile>
        <div className="min-w-0">
          <h2 id={`${id}-title`} className="font-editorial text-[1.5rem] leading-tight">
            {title}
          </h2>
          {note ? <p className="text-small text-ink-soft">{note}</p> : null}
        </div>
      </div>
      {children}
    </section>
  );
}

function Row({ title, removeLabel, onRemove, children }: { title: string; removeLabel: string; onRemove: () => void; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-4 rounded-[1.25rem] border border-card-edge bg-surface p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-small font-semibold">{title}</h3>
        <button
          type="button"
          aria-label={removeLabel}
          onClick={onRemove}
          className="press inline-flex min-h-touch items-center rounded-pill px-3 text-small font-semibold text-ink-soft hover:bg-hairline/70 hover:text-ink"
        >
          Remove
        </button>
      </div>
      {children}
    </div>
  );
}

function ListFooter({ id, count, limit, error, addLabel, onAdd }: { id: string; count: number; limit: number; error?: string; addLabel: string; onAdd: () => void }) {
  const full = count >= limit;
  return (
    <>
      {error ? (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <button id={id} type="button" className={outlinePill} onClick={onAdd} disabled={full}>
          {addLabel}
        </button>
        <p className="text-small text-ink-soft">{full ? `You’ve reached the limit of ${limit}.` : `${count} of ${limit} added.`}</p>
      </div>
    </>
  );
}

/** The left column's first card: photo, name, headline, the server's completeness and what is still missing. */
function ProfileCard({
  name,
  profile,
  headline,
  location,
  onPhoto,
  onPlacing,
  onGoTo,
}: {
  name: string;
  profile: SeekerProfile;
  headline: string;
  location: string;
  onPhoto: (photo: ProfilePhoto | null) => void;
  onPlacing: (placing: boolean) => void;
  onGoTo: (key: string) => void;
}) {
  const value = Math.max(0, Math.min(100, Math.round(profile.completeness)));
  const missing = missingItems(profile);
  return (
    <section aria-label="Your profile card" style={{ "--i": 0 } as React.CSSProperties} className={`shell-rise ${cardClass} flex flex-col items-center gap-5 text-center`}>
      <PhotoEditor name={name} photo={profile.photo ?? null} onChange={onPhoto} onPlacing={onPlacing} />

      <div className="flex w-full min-w-0 flex-col items-center gap-1">
        <p dir="auto" className="font-editorial text-[1.875rem] leading-tight [overflow-wrap:anywhere]">
          {name}
        </p>
        <p dir="auto" className={`[overflow-wrap:anywhere] ${headline.trim() ? "text-ink" : "text-ink-soft italic"}`}>
          {headline.trim() || "Add a headline so employers know what you do"}
        </p>
        {location.trim() ? (
          <p dir="auto" className="flex items-center gap-1 text-small text-ink-soft">
            <MapPinIcon width={15} height={15} /> {location.trim()}
          </p>
        ) : null}
      </div>

      <div className="flex w-full flex-col gap-2 border-t border-card-edge pt-5 text-left">
        <div className="flex items-baseline justify-between gap-2">
          <h2 id="completeness-label" className="text-small font-semibold">
            Profile completeness
          </h2>
          <p className="font-editorial text-[1.75rem] leading-none tabular-nums">{value}%</p>
        </div>
        <div
          role="meter"
          aria-labelledby="completeness-label"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={value}
          aria-valuetext={`${value} percent`}
          className="h-2.5 overflow-hidden rounded-pill bg-hairline"
        >
          <div
            className="h-full w-full origin-left rounded-pill bg-linear-to-r from-tile-blue-from to-tile-blue-to transition-transform duration-(--motion-duration) ease-calm"
            style={{ transform: `scaleX(${value / 100})` }}
          />
        </div>
      </div>

      <div className="w-full text-left">
        {missing.length === 0 ? (
          <p className="flex items-center gap-2 font-semibold">
            <span className="flex size-6 items-center justify-center rounded-full bg-success-tint text-success">
              <CheckIcon width={15} height={15} strokeWidth={2.4} />
            </span>
            Everything is in place
          </p>
        ) : (
          <>
            <h3 className="mb-2 text-small font-semibold">Still to add</h3>
            <ul aria-label="Still to add" className="flex flex-wrap gap-1.5">
              {missing.map((item) => (
                <li key={item.key}>
                  <button
                    type="button"
                    onClick={() => onGoTo(item.key)}
                    className="press inline-flex min-h-10 items-center gap-1.5 rounded-pill border border-dashed border-line bg-surface/60 pr-3.5 pl-2.5 text-small font-medium text-ink-soft transition-colors duration-(--motion-duration) ease-press hover:border-accent hover:text-accent-strong"
                  >
                    <PlusIcon width={14} height={14} strokeWidth={2.4} />
                    {item.label}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}

export function ProfileEditor({ profile, name = "" }: { profile: SeekerProfile; name?: string }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [saved, setSaved] = useState(profile);
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    control,
    reset,
    setError,
    setFocus,
    formState: { errors, isDirty, isSubmitting },
  } = useForm<ProfileFormValues>({
    resolver: zodResolver(profileSchema),
    defaultValues: toFormValues(profile),
  });

  const skills = useFieldArray({ control, name: "skills" });
  const jobs = useFieldArray({ control, name: "experience" });
  const schools = useFieldArray({ control, name: "education" });
  const [headline, location] = useWatch({ control, name: ["headline", "location"] });
  const [skillDraft, setSkillDraft] = useState<SkillDraft>(EMPTY_DRAFT);
  const [placingPhoto, setPlacingPhoto] = useState(false);

  /* A skill typed but not added yet counts as a change, and so does a photo being placed: leaving
     would lose either one. The photo is not part of "Save profile", so the bar only counts the form. */
  const unsaved = isDirty || draftHasText(skillDraft);
  useUnsavedChanges(unsaved || placingPhoto);

  /* The left column sticks while the form scrolls. If it is taller than the window, it first scrolls
     with the page until its bottom shows, then sticks there (see .profile-aside in app-shell.css). */
  const aside = useRef<HTMLElement>(null);
  useEffect(() => {
    const element = aside.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      element.style.setProperty("--aside-h", `${Math.ceil(entry.borderBoxSize?.[0]?.blockSize ?? element.offsetHeight)}px`);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  /* The CV and the photo save on their own. Take only those (and the score) from the answer, so
     anything typed in the form but not saved yet is left alone. */
  function mergeSaved(patch: Partial<SeekerProfile>) {
    setSaved((current) => ({ ...current, ...patch }));
    queryClient.setQueryData<SeekerProfile>(PROFILE_QUERY_KEY, (current) => (current ? { ...current, ...patch } : current));
  }

  function focusLater(id: string) {
    window.setTimeout(() => document.getElementById(id)?.focus(), 0);
  }

  function goTo(key: string) {
    const target = TARGETS[key];
    const section = target && document.getElementById(target.section);
    if (!section) return;
    section.scrollIntoView?.({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" });
    if (target.field) {
      setFocus(target.field);
      return;
    }
    const first = section.querySelector<HTMLElement>("input, textarea, select, button:not([disabled])");
    first?.focus({ preventScroll: true });
  }

  const submit = handleSubmit(onSubmit);

  /** Save profile: a skill still sitting in the boxes is added first (or stops the save with its reason). */
  function onFormSubmit(event: React.FormEvent<HTMLFormElement>) {
    if (draftHasText(skillDraft)) {
      const result = checkSkillDraft(skillDraft, skills.fields);
      if (!result.ok) {
        event.preventDefault();
        setSkillDraft({ ...skillDraft, problem: result.problem });
        const inputs = document.getElementById("skills")?.querySelectorAll<HTMLInputElement>("input");
        inputs?.[result.problem.name ? 0 : 1]?.focus();
        return;
      }
      skills.append(result.skill);
      setSkillDraft(EMPTY_DRAFT);
    }
    void submit(event);
  }

  async function onSubmit(values: ProfileFormValues) {
    setFormError(null);
    try {
      const result = await api.saveSeekerProfile(toInput(values));
      // The answer may not carry the photo (the backend has no photo yet): keep the one we have.
      const next = { ...result, photo: result.photo === undefined ? saved.photo : result.photo };
      queryClient.setQueryData(PROFILE_QUERY_KEY, next);
      setSaved(next);
      reset(toFormValues(next));
      toast.show("Profile saved.", "success");
    } catch (error) {
      setFormError(showApiError(error, setError, (field) => FIELD_KEY.test(field)));
    }
  }

  return (
    <div className="shell-intro flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-editorial text-[2.5rem] leading-[1.05] sm:text-[2.875rem]">Your profile</h1>
        <p className="text-ink-soft">Employers see this when they look for people.</p>
      </header>

      <div className="@container">
        <div className="grid items-start gap-6 @4xl:grid-cols-[19.5rem_minmax(0,1fr)] @6xl:grid-cols-[22rem_minmax(0,1fr)]">
          <aside ref={aside} aria-label="Profile overview" className="profile-aside flex flex-col gap-6">
            <ProfileCard
              name={name}
              profile={saved}
              headline={headline ?? ""}
              location={location ?? ""}
              onPhoto={(photo) => mergeSaved({ photo })}
              onPlacing={setPlacingPhoto}
              onGoTo={goTo}
            />
            <div style={{ "--i": 1 } as React.CSSProperties} className="shell-rise">
              <CvCard cv={saved.cv} onChange={(next) => mergeSaved({ cv: next.cv, completeness: next.completeness })} />
            </div>
          </aside>

          <form onSubmit={onFormSubmit} noValidate aria-label="Edit your profile" className="flex min-w-0 flex-col gap-6">
            {formError ? (
              <p role="alert" className="rounded-control bg-danger-tint p-4 text-small text-danger">
                {formError}
              </p>
            ) : null}

            <FormCard id="about" title="About you" tone="blue" icon={<UserIcon width={20} height={20} strokeWidth={2} />} i={1}>
              <TextField label="Headline" hint="For example: Electrician with 5 years’ experience" error={errors.headline?.message} {...register("headline")} />
              <TextAreaField label="Summary" hint="A few lines about your work and what you are looking for." error={errors.summary?.message} {...register("summary")} />
              <SelectField label="When can you start?" options={availabilityOptions} error={errors.availability?.message} {...register("availability")} />
            </FormCard>

            <FormCard id="location" title="Location" tone="teal" icon={<MapPinIcon width={20} height={20} strokeWidth={2} />} note="Employers search by town." i={2}>
              <TextField label="Town or city" autoComplete="address-level2" hint="For example: Nakuru" error={errors.location?.message} {...register("location")} />
            </FormCard>

            <FormCard id="skills" title="Skills" tone="violet" icon={<LayersIcon width={20} height={20} strokeWidth={2} />} note="Each skill with how many years you have done it." i={3}>
              <SkillTags
                skills={skills.fields}
                limit={PROFILE_LIMITS.skills}
                errors={Array.isArray(errors.skills) ? errors.skills : undefined}
                rootError={errors.skills?.root?.message ?? errors.skills?.message}
                draft={skillDraft}
                onDraft={setSkillDraft}
                onAdd={(skill) => skills.append(skill)}
                onRemove={(index) => skills.remove(index)}
              />
            </FormCard>

            <FormCard id="experience" title="Work experience" tone="amber" icon={<BriefcaseIcon width={20} height={20} strokeWidth={2} />} i={4}>
              {jobs.fields.length === 0 ? <p className="text-small text-ink-soft">No jobs added yet. Start with your most recent one.</p> : null}
              {jobs.fields.map((field, index) => (
                <Row
                  key={field.id}
                  title={`Job ${index + 1}`}
                  removeLabel={`Remove job ${index + 1}`}
                  onRemove={() => {
                    jobs.remove(index);
                    focusLater("add-experience");
                  }}
                >
                  <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-2">
                    <TextField label="Company" error={errors.experience?.[index]?.company?.message} {...register(`experience.${index}.company`)} />
                    <TextField label="Job title" error={errors.experience?.[index]?.title?.message} {...register(`experience.${index}.title`)} />
                    <TextField label="Start date" type="date" error={errors.experience?.[index]?.start?.message} {...register(`experience.${index}.start`)} />
                    <TextField
                      label="End date"
                      type="date"
                      hint="Leave empty if you still work here"
                      error={errors.experience?.[index]?.end?.message}
                      {...register(`experience.${index}.end`)}
                    />
                  </div>
                  <TextAreaField label="What did you do?" error={errors.experience?.[index]?.description?.message} {...register(`experience.${index}.description`)} />
                </Row>
              ))}
              <ListFooter
                id="add-experience"
                count={jobs.fields.length}
                limit={PROFILE_LIMITS.experience}
                error={errors.experience?.root?.message ?? errors.experience?.message}
                addLabel="Add a job"
                onAdd={() => jobs.append({ company: "", title: "", start: "", end: "", description: "" })}
              />
            </FormCard>

            <FormCard id="education" title="Education" tone="green" icon={<CapIcon width={20} height={20} strokeWidth={2} />} i={5}>
              {schools.fields.length === 0 ? <p className="text-small text-ink-soft">No education added yet.</p> : null}
              {schools.fields.map((field, index) => (
                <Row
                  key={field.id}
                  title={`School ${index + 1}`}
                  removeLabel={`Remove school ${index + 1}`}
                  onRemove={() => {
                    schools.remove(index);
                    focusLater("add-education");
                  }}
                >
                  <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-2">
                    <TextField label="School" error={errors.education?.[index]?.school?.message} {...register(`education.${index}.school`)} />
                    <TextField label="Qualification" error={errors.education?.[index]?.qualification?.message} {...register(`education.${index}.qualification`)} />
                    <TextField label="Start date" type="date" hint="Optional" error={errors.education?.[index]?.start?.message} {...register(`education.${index}.start`)} />
                    <TextField
                      label="End date"
                      type="date"
                      hint="Optional. Leave empty if you are still studying"
                      error={errors.education?.[index]?.end?.message}
                      {...register(`education.${index}.end`)}
                    />
                  </div>
                </Row>
              ))}
              <ListFooter
                id="add-education"
                count={schools.fields.length}
                limit={PROFILE_LIMITS.education}
                error={errors.education?.root?.message ?? errors.education?.message}
                addLabel="Add education"
                onAdd={() => schools.append({ school: "", qualification: "", start: "", end: "" })}
              />
            </FormCard>

            <FormCard id="pay" title="Pay you expect" tone="teal" icon={<CardIcon width={20} height={20} strokeWidth={2} />} i={6}>
              <TextField
                label="Expected monthly pay (KES)"
                inputMode="numeric"
                hint="Optional. A whole number, for example 35000"
                error={errors.expected_salary?.message}
                {...register("expected_salary")}
              />
            </FormCard>

            {/* Sticky to the bottom of this column only: never over the sidebar or the left column. The
                page adds scroll padding (app-shell.css) so a focused field is never hidden behind it. */}
            <div data-savebar className="sticky bottom-[calc(var(--shell-tabbar)+0.75rem)] z-20 lg:bottom-5">
              <div className="flex items-center gap-3 rounded-pill border border-card-edge bg-surface/90 py-2 pr-2 pl-5 shadow-[0_10px_30px_-12px_rgb(15_23_42/0.35)] backdrop-blur-md">
                <p aria-live="polite" className="flex min-w-0 flex-1 items-center gap-2 text-small font-medium">
                  <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${unsaved ? "bg-attention" : "bg-success"}`} />
                  <span className="truncate">{unsaved ? "Unsaved changes" : "All changes saved"}</span>
                </p>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  aria-busy={isSubmitting || undefined}
                  className="press inline-flex min-h-touch shrink-0 items-center justify-center rounded-pill bg-hero px-6 font-semibold text-on-hero transition-colors duration-(--motion-duration) ease-press hover:bg-hero-raised disabled:opacity-70"
                >
                  {isSubmitting ? "Saving…" : "Save profile"}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
