"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { SelectField } from "@/components/ui/SelectField";
import { TextAreaField } from "@/components/ui/TextAreaField";
import { TextField } from "@/components/ui/TextField";
import { useToast } from "@/components/ui/Toast";
import { showApiError } from "@/features/auth/apiErrors";
import { api } from "@/lib/api";
import { PROFILE_LIMITS, type SeekerProfile } from "@/lib/api/types";
import { PROFILE_QUERY_KEY } from "./useProfile";
import {
  improveHint,
  profileSchema,
  toFormValues,
  toInput,
  type ProfileFormValues,
} from "./schema";
import { CvCard } from "./CvCard";
import { useUnsavedChanges } from "./useUnsavedChanges";

const availabilityOptions = [
  { value: "now", label: "Right away" },
  { value: "1_month", label: "In 1 month" },
  { value: "3_months", label: "In 3 months" },
] as const;

const FIELD_KEY = /^(headline|summary|location|expected_salary|availability|(skills|experience|education)\.\d+\.\w+)$/;

function Meter({ profile }: { profile: SeekerProfile }) {
  const value = Math.max(0, Math.min(100, Math.round(profile.completeness)));
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="completeness-label" className="text-small font-medium">
          Profile completeness
        </h2>
        <p className="text-headline font-semibold">{value}%</p>
      </div>
      <div
        role="meter"
        aria-labelledby="completeness-label"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-valuetext={`${value} percent`}
        className="h-3 overflow-hidden rounded-pill bg-hairline"
      >
        <div
          className="h-full rounded-pill bg-accent transition-[width] duration-(--motion-duration) ease-calm"
          style={{ width: `${value}%` }}
        />
      </div>
      <p className="text-small text-ink-soft">{improveHint(profile)}</p>
    </Card>
  );
}

function Row({
  title,
  removeLabel,
  onRemove,
  children,
}: {
  title: string;
  removeLabel: string;
  onRemove: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4 rounded-control border border-hairline bg-canvas p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-small font-medium">{title}</h3>
        <Button variant="quiet" aria-label={removeLabel} onClick={onRemove}>
          Remove
        </Button>
      </div>
      {children}
    </div>
  );
}

function Section({
  title,
  count,
  limit,
  error,
  children,
  addId,
  addLabel,
  onAdd,
}: {
  title: string;
  count: number;
  limit: number;
  error?: string;
  children: React.ReactNode;
  addId: string;
  addLabel: string;
  onAdd: () => void;
}) {
  const full = count >= limit;
  return (
    <Card className="flex flex-col gap-4">
      <h2 className="text-headline font-semibold">{title}</h2>
      {error ? (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      ) : null}
      {children}
      <Button id={addId} variant="secondary" onClick={onAdd} disabled={full}>
        {addLabel}
      </Button>
      <p className="text-small text-ink-soft">
        {full ? `You’ve reached the limit of ${limit}.` : `${count} of ${limit} added.`}
      </p>
    </Card>
  );
}

export function ProfileEditor({ profile }: { profile: SeekerProfile }) {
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
    formState: { errors, isDirty, isSubmitting },
  } = useForm<ProfileFormValues>({
    resolver: zodResolver(profileSchema),
    defaultValues: toFormValues(profile),
  });

  const skills = useFieldArray({ control, name: "skills" });
  const jobs = useFieldArray({ control, name: "experience" });
  const schools = useFieldArray({ control, name: "education" });

  useUnsavedChanges(isDirty);

  // The CV saves on its own. Take only the CV and the score from the answer, so anything typed
  // in the form but not saved yet is left alone.
  function onCvChange(next: SeekerProfile) {
    setSaved((current) => ({ ...current, cv: next.cv, completeness: next.completeness }));
    queryClient.setQueryData<SeekerProfile>(PROFILE_QUERY_KEY, (current) =>
      current ? { ...current, cv: next.cv, completeness: next.completeness } : next,
    );
  }

  function focusAfterRemove(id: string) {
    window.setTimeout(() => document.getElementById(id)?.focus(), 0);
  }

  async function onSubmit(values: ProfileFormValues) {
    setFormError(null);
    try {
      const result = await api.saveSeekerProfile(toInput(values));
      queryClient.setQueryData(PROFILE_QUERY_KEY, result);
      setSaved(result);
      reset(toFormValues(result));
      toast.show("Profile saved.", "success");
    } catch (error) {
      setFormError(showApiError(error, setError, (field) => FIELD_KEY.test(field)));
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex max-w-2xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-display font-semibold">Your profile</h1>
        <p className="text-ink-soft">Employers see this when they look for people.</p>
      </div>

      <Meter profile={saved} />

      <CvCard cv={saved.cv} onChange={onCvChange} />

      {formError ? (
        <p role="alert" className="rounded-control bg-danger-tint p-4 text-small text-danger">
          {formError}
        </p>
      ) : null}

      <Card className="flex flex-col gap-5">
        <h2 className="text-headline font-semibold">About you</h2>
        <TextField
          label="Headline"
          hint="For example: Electrician with 5 years’ experience"
          error={errors.headline?.message}
          {...register("headline")}
        />
        <TextAreaField label="Summary" error={errors.summary?.message} {...register("summary")} />
        <TextField label="Location" autoComplete="address-level2" error={errors.location?.message} {...register("location")} />
        <TextField
          label="Expected monthly pay (KES)"
          inputMode="numeric"
          hint="Optional"
          error={errors.expected_salary?.message}
          {...register("expected_salary")}
        />
        <SelectField
          label="When can you start?"
          options={availabilityOptions}
          error={errors.availability?.message}
          {...register("availability")}
        />
      </Card>

      <Section
        title="Skills"
        count={skills.fields.length}
        limit={PROFILE_LIMITS.skills}
        error={errors.skills?.root?.message ?? errors.skills?.message}
        addId="add-skill"
        addLabel="Add a skill"
        onAdd={() => skills.append({ name: "", years: "" })}
      >
        {skills.fields.map((field, index) => (
          <Row
            key={field.id}
            title={`Skill ${index + 1}`}
            removeLabel={`Remove skill ${index + 1}`}
            onRemove={() => {
              skills.remove(index);
              focusAfterRemove("add-skill");
            }}
          >
            <div className="grid grid-cols-[1fr_7rem] gap-3">
              <TextField label="Skill" error={errors.skills?.[index]?.name?.message} {...register(`skills.${index}.name`)} />
              <TextField
                label="Years"
                inputMode="decimal"
                error={errors.skills?.[index]?.years?.message}
                {...register(`skills.${index}.years`)}
              />
            </div>
          </Row>
        ))}
      </Section>

      <Section
        title="Work experience"
        count={jobs.fields.length}
        limit={PROFILE_LIMITS.experience}
        error={errors.experience?.root?.message ?? errors.experience?.message}
        addId="add-experience"
        addLabel="Add a job"
        onAdd={() => jobs.append({ company: "", title: "", start: "", end: "", description: "" })}
      >
        {jobs.fields.map((field, index) => (
          <Row
            key={field.id}
            title={`Job ${index + 1}`}
            removeLabel={`Remove job ${index + 1}`}
            onRemove={() => {
              jobs.remove(index);
              focusAfterRemove("add-experience");
            }}
          >
            <TextField label="Company" error={errors.experience?.[index]?.company?.message} {...register(`experience.${index}.company`)} />
            <TextField label="Job title" error={errors.experience?.[index]?.title?.message} {...register(`experience.${index}.title`)} />
            <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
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
      </Section>

      <Section
        title="Education"
        count={schools.fields.length}
        limit={PROFILE_LIMITS.education}
        error={errors.education?.root?.message ?? errors.education?.message}
        addId="add-education"
        addLabel="Add education"
        onAdd={() => schools.append({ school: "", qualification: "", start: "", end: "" })}
      >
        {schools.fields.map((field, index) => (
          <Row
            key={field.id}
            title={`School ${index + 1}`}
            removeLabel={`Remove school ${index + 1}`}
            onRemove={() => {
              schools.remove(index);
              focusAfterRemove("add-education");
            }}
          >
            <TextField label="School" error={errors.education?.[index]?.school?.message} {...register(`education.${index}.school`)} />
            <TextField label="Qualification" error={errors.education?.[index]?.qualification?.message} {...register(`education.${index}.qualification`)} />
            <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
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
      </Section>

      <div className="sticky bottom-(--shell-tabbar) -mx-4 flex lg:bottom-0 items-center gap-3 border-t border-hairline bg-surface px-4 py-3">
        <Button type="submit" loading={isSubmitting} className="flex-1 sm:flex-none">
          Save profile
        </Button>
        <p className="text-small text-ink-soft" aria-live="polite">
          {isDirty ? "You have unsaved changes." : "All changes saved."}
        </p>
      </div>
    </form>
  );
}
