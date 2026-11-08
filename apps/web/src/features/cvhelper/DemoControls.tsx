"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { aiDemo } from "@/lib/api";
import { CONSENT_KEY } from "./useCvHelper";

export const MODES = [
  { value: "", label: "Behave normally" },
  { value: "consent", label: "403: say I have not agreed" },
  { value: "limit", label: "429: this month’s turns used up" },
  { value: "busy", label: "429: one request already running" },
  { value: "disabled", label: "503: helper switched off" },
  { value: "budget", label: "503: monthly budget reached" },
  { value: "unavailable", label: "503: helper busy" },
  { value: "error", label: "502: helper failed" },
  { value: "bad_output", label: "502: unusable answer" },
] as const;

/**
 * Mock mode only: makes the next AI calls fail on purpose, so each state can be shown. The seeker's CV
 * helper and the employer's job draft share the one switch. `modes` limits the list to what applies.
 */
export function DemoControls({
  demo,
  modes = MODES.map((m) => m.value),
  hint,
}: {
  demo: NonNullable<typeof aiDemo>;
  modes?: readonly string[];
  hint?: React.ReactNode;
}) {
  const client = useQueryClient();
  const mode = useQuery({ queryKey: ["ai", "mock-mode"], queryFn: () => demo.get(), staleTime: Infinity });
  const set = useMutation({
    mutationFn: (value: string) => demo.set(value),
    onSuccess: (data) => {
      client.setQueryData(["ai", "mock-mode"], data);
      void client.invalidateQueries({ queryKey: CONSENT_KEY });
    },
  });
  return (
    <details className="max-w-3xl rounded-card-lg border border-dashed border-line p-4 text-small">
      <summary className="min-h-touch cursor-pointer py-2 font-semibold">Demo controls (mock mode only)</summary>
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1.5">
          <span className="font-medium">Make every helper call…</span>
          <select
            className="min-h-control rounded-control border border-line bg-surface px-4 text-body"
            value={mode.data?.mode ?? ""}
            onChange={(event) => set.mutate(event.target.value)}
          >
            {MODES.filter((m) => modes.includes(m.value)).map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        {hint ?? (
          <p className="text-ink-soft">
            In “Write my CV” you can also type <code>[demo:error]</code>, <code>[demo:limit]</code>, <code>[demo:disabled]</code>, <code>[demo:busy]</code> or <code>[demo:unavailable]</code> in the jobs box to force one failure for that request.
          </p>
        )}
      </div>
    </details>
  );
}
