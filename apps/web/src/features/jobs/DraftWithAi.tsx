"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/Button";
import { TextAreaField } from "@/components/ui/TextAreaField";
import { TextField } from "@/components/ui/TextField";
import { DemoControls } from "@/features/cvhelper/DemoControls";
import { Progress } from "@/features/cvhelper/Progress";
import { aiDemo, api, ApiError, JOB_DRAFT_LIMITS } from "@/lib/api";
import type { AiJobDraft, JobDraftInput } from "@/lib/api";
import { describeDraftError } from "./messages";
import { fromDraft } from "./schema";
import type { JobFormValues } from "./schema";

const L = JOB_DRAFT_LIMITS;
const tooLong = (max: number) => `Use ${max.toLocaleString("en-US")} characters or fewer.`;

export const notesSchema = z.object({
  role: z.string().trim().min(1, "Enter the job, for example “Shop supervisor”.").max(L.role, tooLong(L.role)),
  location: z.string().refine((v) => v.trim().length <= L.location, tooLong(L.location)),
  duties: z.string().trim().min(1, "Write at least one thing the person will do.").max(L.duties, tooLong(L.duties)),
  must_haves: z.string().refine((v) => v.trim().length <= L.must_haves, tooLong(L.must_haves)),
  pay: z.string().refine((v) => v.trim().length <= L.pay, tooLong(L.pay)),
});
export type NotesValues = z.infer<typeof notesSchema>;

const STEPS = ["Reading your notes", "Taking out phone numbers and emails", "Writing the job", "Checking nothing was made up"] as const;

/**
 * What goes into the form from a draft. The server must not add pay, years or skills the employer did
 * not write about, and this is a second check: when the notes had no pay, the pay stays empty; when they
 * had no "must have" line, the years and skills stay empty. "[add detail]" is kept as it is.
 */
export function valuesFromDraft(draft: AiJobDraft, notes: Pick<NotesValues, "pay" | "must_haves">): JobFormValues {
  const values = fromDraft(draft);
  if (!notes.pay.trim()) values.salary = "";
  if (!notes.must_haves.trim()) {
    values.years = "";
    values.skills = [];
  }
  return values;
}

type Props = {
  /** True when the form already has something typed, so the draft will replace it. */
  replaces: boolean;
  onDraft: (values: JobFormValues, draft: AiJobDraft) => void;
  /** Where the employer was, to start the notes with a place and role already typed. */
  initial?: { role?: string; location?: string };
};

/**
 * "Draft with AI": a few notes in, a draft out, filled into the job form below. Nothing is saved by the
 * draft. It takes seconds, so there is a calm wait screen. Failures are said plainly and none of them
 * blames the employer.
 */
export function DraftWithAi({ replaces, onDraft, initial }: Props) {
  const [open, setOpen] = useState(false);
  const [last, setLast] = useState<AiJobDraft | null>(null);
  const run = useMutation({
    mutationFn: (notes: NotesValues) => {
      const input: JobDraftInput = { role: notes.role.trim(), duties: notes.duties.trim() };
      if (notes.location.trim()) input.location = notes.location.trim();
      if (notes.must_haves.trim()) input.must_haves = notes.must_haves.trim();
      if (notes.pay.trim()) input.pay = notes.pay.trim();
      return api.draftJob(input).then((draft) => ({ draft, notes }));
    },
    onSuccess: ({ draft, notes }) => {
      setLast(draft);
      setOpen(false);
      onDraft(valuesFromDraft(draft, notes), draft);
    },
  });
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<NotesValues>({
    resolver: zodResolver(notesSchema),
    defaultValues: { role: initial?.role ?? "", location: initial?.location ?? "", duties: "", must_haves: "", pay: "" },
  });

  const serverFields = run.error instanceof ApiError ? run.error.fields : {};
  const problem = run.isError ? describeDraftError(run.error) : null;

  if (run.isPending) return <Progress heading="h2" title="Drafting your job" steps={STEPS} slowNote="Still working. Longer notes take a little more time." />;

  return (
    <section aria-labelledby="ai-draft-title" className="flex flex-col gap-4 rounded-card-lg border border-card-edge bg-card-warm p-6 shadow-card-soft">
      <div className="flex flex-col gap-1">
        <h2 id="ai-draft-title" className="text-headline font-bold">
          Draft with AI
        </h2>
        <p className="text-ink-soft">
          Type a few notes and we write a first draft. We only use what you write: no pay, benefits or requirements are added. Where we do not know something, it says “[add detail]” for you to fill in.
        </p>
      </div>

      {last && !open && !problem ? (
        <p role="status" className="rounded-control bg-accent-tint px-4 py-3 font-semibold text-accent-strong">
          Draft filled in below. Check every detail before you save or publish it. {last.usage.remaining} of {last.usage.limit_per_month} drafts left this month.
        </p>
      ) : null}

      {problem ? (
        <div role="alert" className="flex flex-col gap-2 rounded-control border-2 border-danger bg-danger-tint p-4">
          <h3 className="font-bold text-danger">{problem.title}</h3>
          <p className="[overflow-wrap:anywhere]">{problem.text}</p>
          {problem.canRetry ? (
            <Button className="self-start" onClick={() => void handleSubmit((notes) => run.mutate(notes))()}>
              Try again
            </Button>
          ) : null}
        </div>
      ) : null}

      {open || problem ? (
        <form noValidate onSubmit={handleSubmit((notes) => run.mutate(notes))} className="flex flex-col gap-4">
          <TextField label="Job" hint="For example: Shop supervisor" error={errors.role?.message ?? serverFields.role} {...register("role")} />
          <TextField label="Place (optional)" error={errors.location?.message ?? serverFields.location} {...register("location")} />
          <TextAreaField
            label="What will they do?"
            rows={5}
            hint="One thing per line. For example: Open and close the shop. Count the cash each evening."
            error={errors.duties?.message ?? serverFields.duties}
            {...register("duties")}
          />
          <TextAreaField
            label="Must-haves (optional)"
            rows={3}
            hint="Separate with commas. For example: customer service, cash handling, 2 years in retail"
            error={errors.must_haves?.message ?? serverFields.must_haves}
            {...register("must_haves")}
          />
          <TextField label="Pay (optional)" hint="As you would say it, for example: KES 40,000 to 60,000 a month" error={errors.pay?.message ?? serverFields.pay} {...register("pay")} />
          <p className="text-small text-ink-soft">Please do not type phone numbers, emails or links. They are removed before anything is sent.</p>
          {replaces ? <p className="text-small font-semibold text-attention">This replaces the title, description, place, years, pay and skills already in the form.</p> : null}
          <div className="flex flex-wrap gap-3">
            <Button type="submit">Write the draft</Button>
            {!problem ? (
              <Button variant="quiet" onClick={() => setOpen(false)}>
                Cancel
              </Button>
            ) : null}
          </div>
          {aiDemo ? (
            <DemoControls
              demo={aiDemo}
              modes={["", "limit", "busy", "disabled", "budget", "unavailable", "error", "bad_output"]}
              hint={
                <p className="text-ink-soft">
                  You can also type <code>[demo:error]</code>, <code>[demo:limit]</code>, <code>[demo:busy]</code>, <code>[demo:disabled]</code>, <code>[demo:budget]</code> or <code>[demo:unavailable]</code> in the “What will they do?” box to force one failure for that request.
                </p>
              }
            />
          ) : null}
        </form>
      ) : (
        <Button variant="secondary" className="self-start" aria-expanded={false} onClick={() => setOpen(true)}>
          {last ? "Draft again" : "Draft with AI"}
        </Button>
      )}
    </section>
  );
}
