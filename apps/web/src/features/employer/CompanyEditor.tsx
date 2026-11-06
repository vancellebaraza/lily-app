"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Button } from "@/components/ui/Button";
import { TextAreaField } from "@/components/ui/TextAreaField";
import { TextField } from "@/components/ui/TextField";
import { useToast } from "@/components/ui/Toast";
import { showApiError } from "@/features/auth/apiErrors";
import { useUnsavedChanges } from "@/features/profile/useUnsavedChanges";
import { ProgressRing } from "@/features/seeker/ProgressRing";
import { api, COMPANY_LIMITS, type CompanyProfile } from "@/lib/api";
import { COMPANY_TOTAL, companyDoneCount, companyPercent, missingCompanyItems } from "./missing";
import { COMPANY_FIELDS, companySchema, toFormValues, toInput, type CompanyFormValues } from "./schema";
import { COMPANY_QUERY_KEY } from "./useCompany";

const card = "rounded-card-lg border border-card-edge bg-card-warm p-6 shadow-card-soft";

/** A plain sentence about what is still empty, based on what is saved now. */
function hint(profile: CompanyProfile): string {
  const missing = missingCompanyItems(profile).map((item) => item.label.toLowerCase());
  if (missing.length === 0) return "Your company profile is complete.";
  const list = missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(", ")} and ${missing[missing.length - 1]}`;
  return `Still to add: ${list}.`;
}

function Progress({ profile }: { profile: CompanyProfile }) {
  return (
    <section aria-labelledby="company-progress" className={`${card} flex items-center gap-5`}>
      <ProgressRing
        percent={companyPercent(profile)}
        done={companyDoneCount(profile)}
        total={COMPANY_TOTAL}
        animate={false}
        label="Company profile completeness"
      />
      <div className="flex min-w-0 flex-col gap-1">
        <h2 id="company-progress" className="text-headline font-bold">
          Company profile
        </h2>
        <p className="text-ink-soft">
          {companyDoneCount(profile)} of {COMPANY_TOTAL} filled in
        </p>
        <p className="text-small text-ink-soft">{hint(profile)}</p>
      </div>
    </section>
  );
}

export function CompanyEditor({ company }: { company: CompanyProfile }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [saved, setSaved] = useState(company);
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    setError,
    control,
    formState: { errors, isDirty, isSubmitting },
  } = useForm<CompanyFormValues>({
    resolver: zodResolver(companySchema),
    defaultValues: toFormValues(company),
  });

  useUnsavedChanges(isDirty);
  const descriptionLength = useWatch({ control, name: "description" }).length;

  async function onSubmit(values: CompanyFormValues) {
    setFormError(null);
    try {
      const result = await api.saveCompanyProfile(toInput(values));
      queryClient.setQueryData(COMPANY_QUERY_KEY, result);
      setSaved(result);
      reset(toFormValues(result));
      toast.show("Company profile saved.", "success");
    } catch (error) {
      setFormError(showApiError(error, setError, COMPANY_FIELDS));
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-display font-semibold">Company profile</h1>
        <p className="text-ink-soft">Candidates see this when they look at your jobs.</p>
      </div>

      <Progress profile={saved} />

      {formError ? (
        <p role="alert" className="rounded-control bg-danger-tint p-4 text-small text-danger">
          {formError}
        </p>
      ) : null}

      <section aria-labelledby="company-about" className={`${card} flex flex-col gap-5`}>
        <h2 id="company-about" className="text-headline font-semibold">
          Company details
        </h2>
        <TextField label="Company name" autoComplete="organization" error={errors.company_name?.message} {...register("company_name")} />
        <TextField
          label="Industry"
          hint="For example: Retail, Construction, Logistics"
          error={errors.industry?.message}
          {...register("industry")}
        />
        <TextField label="Company size" hint="For example: 11-50" error={errors.size?.message} {...register("size")} />
        <TextField label="Location" autoComplete="address-level2" error={errors.location?.message} {...register("location")} />
      </section>

      <section aria-labelledby="company-online" className={`${card} flex flex-col gap-5`}>
        <h2 id="company-online" className="text-headline font-semibold">
          Tell candidates more
        </h2>
        <TextField
          label="Website"
          type="text"
          inputMode="url"
          autoComplete="url"
          hint="Starts with http:// or https://. Optional"
          error={errors.website?.message}
          {...register("website")}
        />
        <TextAreaField
          label="About the company"
          hint={`Up to ${COMPANY_LIMITS.description.toLocaleString("en-US")} characters (${descriptionLength.toLocaleString("en-US")} used)`}
          rows={6}
          error={errors.description?.message}
          {...register("description")}
        />
      </section>

      <div className="sticky bottom-(--shell-tabbar) -mx-4 flex items-center gap-3 border-t border-hairline bg-surface px-4 py-3 lg:bottom-0">
        <Button type="submit" loading={isSubmitting} className="flex-1 sm:flex-none">
          Save company profile
        </Button>
        <p className="text-small text-ink-soft" aria-live="polite">
          {isDirty ? "You have unsaved changes." : "All changes saved."}
        </p>
      </div>
    </form>
  );
}
