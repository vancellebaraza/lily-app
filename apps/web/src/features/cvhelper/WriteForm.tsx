"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/Button";
import { TextAreaField } from "@/components/ui/TextAreaField";
import { TextField } from "@/components/ui/TextField";
import { useSession } from "@/features/auth/session";
import { api, ApiError, CREATE_CV_LIMITS } from "@/lib/api";
import type { AiCv } from "@/lib/api";
import { describeAiError } from "./messages";
import { ProblemPanel } from "./ProblemPanel";
import { Progress } from "./Progress";
import { CONSENT_KEY } from "./useCvHelper";

const L = CREATE_CV_LIMITS;
const tooLong = (max: number) => `Use ${max.toLocaleString("en-US")} characters or fewer.`;

/** Skills are typed as one line, separated by commas or new lines. */
export const splitSkills = (text: string) => [...new Set(text.split(/[,\n]/).map((s) => s.trim().replace(/\s+/g, " ")).filter(Boolean))];

export const writeSchema = z.object({
  name: z.string().trim().min(1, "Enter your name.").max(L.name, tooLong(L.name)),
  history: z.string().trim().min(1, "Tell us about your jobs, even briefly.").max(L.history, tooLong(L.history)),
  education: z.string().max(L.education, tooLong(L.education)),
  skills: z
    .string()
    .refine((value) => splitSkills(value).length <= L.skills, `Add up to ${L.skills} skills.`)
    .refine((value) => splitSkills(value).every((s) => s.length <= L.skill), `Keep each skill to ${L.skill} characters or fewer.`),
});
type WriteValues = z.infer<typeof writeSchema>;

const STEPS = ["Reading what you wrote", "Taking out phone numbers and emails", "Writing each section", "Checking nothing was made up"] as const;

/** "Write my CV": a short form, then the shared result view. Phone numbers and emails typed here are removed before sending. */
export function WriteForm({ onResult }: { onResult: (cv: AiCv) => void }) {
  const { user } = useSession();
  const client = useQueryClient();
  const run = useMutation({ mutationFn: (values: WriteValues) => api.createCv({ name: values.name.trim(), history: values.history.trim(), education: values.education.trim() || undefined, skills: splitSkills(values.skills) }), onSuccess: onResult });
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<WriteValues>({
    resolver: zodResolver(writeSchema),
    defaultValues: { name: user?.full_name ?? "", history: "", education: "", skills: "" },
  });

  if (run.isPending) return <Progress title="Writing your CV" steps={STEPS} />;

  const serverFields = run.error instanceof ApiError ? run.error.fields : {};
  const problem = run.isError ? describeAiError(run.error) : null;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-display font-semibold">Write my CV</h1>
        <p className="max-w-prose text-ink-soft">
          Tell us what you have done. We turn it into a CV. We only use what you write: if you leave something out, the CV says “[add detail]” so you can fill it in.
        </p>
      </header>

      {problem ? (
        <ProblemPanel
          problem={problem}
          onRetry={() => handleSubmit((values) => run.mutate(values))()}
          onConsent={() => void client.invalidateQueries({ queryKey: CONSENT_KEY })}
        />
      ) : null}

      <form noValidate onSubmit={handleSubmit((values) => run.mutate(values))} className="flex max-w-3xl flex-col gap-5">
        <TextField
          label="Your name"
          autoComplete="name"
          error={errors.name?.message ?? serverFields.name}
          hint="This is only copied onto the CV."
          {...register("name")}
        />
        <TextAreaField
          label="Your jobs"
          rows={8}
          error={errors.history?.message ?? serverFields.history}
          hint="One job per line: what you did, where, and when. For example: Cashier at Naivas, 2021 to 2024, served customers and counted cash."
          {...register("history")}
        />
        <TextAreaField
          label="Education and training (optional)"
          rows={4}
          error={errors.education?.message ?? serverFields.education}
          hint="One per line. For example: KCSE, Moi Girls High School, 2016."
          {...register("education")}
        />
        <TextField
          label="Skills (optional)"
          error={errors.skills?.message ?? serverFields.skills}
          hint="Separate them with commas. For example: customer service, cash handling, Excel."
          {...register("skills")}
        />
        <p className="text-small text-ink-soft">Please do not type phone numbers, emails or links. They are removed before anything is sent.</p>
        <div>
          <Button type="submit" size="lg">
            Write my CV
          </Button>
        </div>
      </form>
    </div>
  );
}
