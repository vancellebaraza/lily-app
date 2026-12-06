"use client";

import { useRef, useState } from "react";
import { TextField } from "@/components/ui/TextField";
import { XIcon } from "@/components/ui/icons";
import { skillSchema } from "./schema";

export type SkillValue = { name: string; years: string };
/** What is typed in the two boxes but not added yet, and why it cannot be added (if it was tried). */
export type SkillDraft = SkillValue & { problem: { name?: string; years?: string } };
export const EMPTY_DRAFT: SkillDraft = { name: "", years: "", problem: {} };

export const draftHasText = (draft: SkillDraft) => draft.name.trim() !== "" || draft.years.trim() !== "";

/** Checks a typed skill against the rules and the skills already added. */
export function checkSkillDraft(draft: SkillValue, existing: SkillValue[]): { ok: true; skill: SkillValue } | { ok: false; problem: SkillDraft["problem"] } {
  const skill = { name: draft.name.trim(), years: draft.years.trim() };
  const parsed = skillSchema.safeParse(skill);
  const problem: SkillDraft["problem"] = {};
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = issue.path[0] as "name" | "years";
      problem[key] ??= issue.message;
    }
  }
  if (!problem.name && existing.some((item) => item.name.trim().toLowerCase() === skill.name.toLowerCase())) {
    problem.name = "You already added this skill.";
  }
  return problem.name || problem.years ? { ok: false, problem } : { ok: true, skill };
}

type FieldError = { name?: { message?: string }; years?: { message?: string } } | undefined;

const yearsLabel = (years: string) => `${years} ${Number(years) === 1 ? "yr" : "yrs"}`;

/**
 * Skills as tags. Type a skill and its years, press Enter (or Add), and it becomes a chip; the × on a
 * chip removes it. Each skill keeps its years, because the server needs them. Enter never submits
 * the profile form from here.
 */
export function SkillTags({
  skills,
  limit,
  errors,
  rootError,
  draft,
  onDraft,
  onAdd,
  onRemove,
}: {
  skills: (SkillValue & { id: string })[];
  limit: number;
  /** Server or form errors for saved chips, by index. */
  errors?: FieldError[];
  rootError?: string;
  /** The typed skill lives with the form, so "Save profile" can add it instead of dropping it. */
  draft: SkillDraft;
  onDraft: (draft: SkillDraft) => void;
  onAdd: (skill: SkillValue) => void;
  onRemove: (index: number) => void;
}) {
  const { name, years, problem } = draft;
  const [lastAdded, setLastAdded] = useState<string | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const yearsInput = useRef<HTMLInputElement>(null);
  const full = skills.length >= limit;

  function add() {
    const result = checkSkillDraft(draft, skills);
    if (!result.ok) {
      onDraft({ ...draft, problem: result.problem });
      (result.problem.name ? nameInput : yearsInput).current?.focus();
      return;
    }
    onAdd(result.skill);
    setLastAdded(result.skill.name.toLowerCase());
    onDraft(EMPTY_DRAFT);
    nameInput.current?.focus();
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>, which: "name" | "years") {
    if (event.key === "Enter") {
      event.preventDefault();
      add();
    } else if (event.key === "," && which === "name") {
      // A comma finishes the skill name, like in most tag inputs.
      event.preventDefault();
      if (years.trim()) add();
      else yearsInput.current?.focus();
    }
  }

  const chipErrors = skills
    .map((skill, index) => {
      const message = errors?.[index]?.name?.message ?? errors?.[index]?.years?.message;
      return message ? `${skill.name}: ${message}` : null;
    })
    .filter(Boolean);

  return (
    <div className="flex flex-col gap-4">
      {skills.length > 0 ? (
        <ul aria-label="Your skills" className="flex flex-wrap gap-2">
          {skills.map((skill, index) => {
            const bad = Boolean(errors?.[index]);
            return (
              <li
                key={skill.id}
                className={`${skill.name.toLowerCase() === lastAdded ? "chip-in " : ""}inline-flex max-w-full items-center gap-1.5 rounded-pill border py-1 pr-1 pl-3.5 text-small font-medium ${
                  bad ? "border-danger bg-danger-tint text-danger" : "border-card-edge bg-surface"
                }`}
              >
                <span dir="auto" className="min-w-0 truncate">
                  {skill.name}
                </span>
                <span className="shrink-0 text-ink-soft">· {yearsLabel(skill.years)}</span>
                <button
                  type="button"
                  aria-label={`Remove ${skill.name}`}
                  onClick={() => {
                    onRemove(index);
                    nameInput.current?.focus();
                  }}
                  className="press flex size-8 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-hairline hover:text-ink"
                >
                  <XIcon width={16} height={16} strokeWidth={2.2} />
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-small text-ink-soft">No skills yet. Add what you are good at, like “Customer service” or “Electrical wiring”.</p>
      )}

      {rootError || chipErrors.length > 0 ? (
        <div role="alert" className="flex flex-col gap-1 text-small text-danger">
          {rootError ? <p>{rootError}</p> : null}
          {chipErrors.map((message) => (
            <p key={message}>{message}</p>
          ))}
        </div>
      ) : null}

      {full ? (
        <p className="text-small text-ink-soft">You’ve reached the limit of {limit} skills. Remove one to add another.</p>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)_6rem] items-start gap-3 sm:grid-cols-[minmax(0,1fr)_7rem_auto]">
          <TextField
            ref={nameInput}
            label="Skill"
            placeholder="e.g. Electrical wiring"
            autoComplete="off"
            enterKeyHint="next"
            value={name}
            error={problem.name}
            onChange={(event) => onDraft({ ...draft, name: event.target.value, problem: { ...problem, name: undefined } })}
            onKeyDown={(event) => onKeyDown(event, "name")}
          />
          <TextField
            ref={yearsInput}
            label="Years"
            inputMode="decimal"
            enterKeyHint="done"
            value={years}
            error={problem.years}
            onChange={(event) => onDraft({ ...draft, years: event.target.value, problem: { ...problem, years: undefined } })}
            onKeyDown={(event) => onKeyDown(event, "years")}
          />
          <button
            type="button"
            onClick={add}
            className="press col-span-2 inline-flex min-h-touch items-center justify-center rounded-pill border border-line px-5 font-semibold transition-colors duration-(--motion-duration) ease-press hover:bg-hairline/60 sm:col-span-1 sm:mt-[1.875rem]"
          >
            Add skill
          </button>
        </div>
      )}
      <p className="text-small text-ink-soft">
        {skills.length} of {limit} added. Press Enter to add a skill.
      </p>
    </div>
  );
}
