"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button, buttonClass } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { FileIcon, PlusIcon, SearchIcon } from "@/components/ui/icons";
import { GlossTile } from "@/components/ui/GlossTile";
import { useProfile } from "@/features/profile/useProfile";
import { aiDemo, api } from "@/lib/api";
import type { AiCv } from "@/lib/api";
import { ConsentScreen, NotAvailable } from "./ConsentScreen";
import { describeAiError } from "./messages";
import { ProblemPanel } from "./ProblemPanel";
import { Progress } from "./Progress";
import { ResultView } from "./ResultView";
import { ReviewView } from "./ReviewView";
import { CONSENT_KEY, useAiConsent } from "./useCvHelper";
import { WriteForm } from "./WriteForm";
import "./cvhelper.css";

type View = "hub" | "review" | "improve" | "write";
const VIEWS: readonly View[] = ["hub", "review", "improve", "write"];

const MODES = [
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

/** Mock mode only: makes the next AI calls fail on purpose, so each state can be shown. */
function DemoControls({ demo }: { demo: NonNullable<typeof aiDemo> }) {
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
            {MODES.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <p className="text-ink-soft">
          In “Write my CV” you can also type <code>[demo:error]</code>, <code>[demo:limit]</code>, <code>[demo:disabled]</code>, <code>[demo:busy]</code> or <code>[demo:unavailable]</code> in the jobs box to force one failure for that request.
        </p>
      </div>
    </details>
  );
}

function Entry({ href, tone, icon, title, text }: { href: string; tone: "blue" | "teal" | "violet"; icon: React.ReactNode; title: string; text: string }) {
  return (
    <li>
      <Link
        href={href}
        className="press flex h-full min-h-touch flex-col gap-3 rounded-card-lg border border-card-edge bg-card-warm p-6 shadow-card-soft hover:bg-surface"
      >
        <GlossTile tone={tone} squircle>
          {icon}
        </GlossTile>
        <span className="text-headline font-bold">{title}</span>
        <span className="text-ink-soft">{text}</span>
      </Link>
    </li>
  );
}

/** The newer wording (employer summaries). The CV tools keep working, so this does not block anything. */
function RenewalNotice({ onOpen }: { onOpen: () => void }) {
  return (
    <section role="status" className="flex max-w-3xl flex-col gap-3 rounded-card-lg border border-card-edge bg-accent-tint p-5">
      <h2 className="text-headline font-bold">The wording has changed</h2>
      <p>Your CV tools keep working. Please read the new wording and agree again so employers can see a short AI summary of your profile.</p>
      <Button variant="secondary" className="self-start" onClick={onOpen}>
        Read and agree
      </Button>
    </section>
  );
}

function Improve({ onResult }: { onResult: (cv: AiCv) => void }) {
  const client = useQueryClient();
  const profile = useProfile();
  const run = useMutation({ mutationFn: () => api.rewriteCv(), onSuccess: onResult });
  const noCv = profile.isSuccess && profile.data.cv === null;
  if (run.isPending) {
    return <Progress title="Improving your CV" steps={["Reading your CV", "Taking out phone numbers and emails", "Fixing spelling and wording", "Checking nothing was made up"]} />;
  }
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-display font-semibold">Improve my CV</h1>
        <p className="max-w-prose text-ink-soft">
          We rewrite the CV you uploaded: clearer wording, spelling and grammar fixed. We never add facts. Where something is missing it says “[add detail]” for you to fill in. You edit the result before using it.
        </p>
      </header>
      {noCv ? (
        <section className="flex flex-col gap-3 rounded-card-lg border border-card-edge bg-card-warm p-6 shadow-card-soft">
          <h2 className="text-headline font-bold">Upload your CV first</h2>
          <p className="text-ink-soft">This reads the CV on your profile. You do not have one yet.</p>
          <Link href="/seeker/profile#cv" className={buttonClass("primary", "self-start")}>
            Add my CV
          </Link>
        </section>
      ) : run.isError ? (
        <ProblemPanel problem={describeAiError(run.error)} onRetry={() => run.mutate()} onConsent={() => void client.invalidateQueries({ queryKey: CONSENT_KEY })} />
      ) : (
        <Button size="lg" className="self-start" onClick={() => run.mutate()}>
          Improve my CV
        </Button>
      )}
    </div>
  );
}

function Skeleton() {
  return (
    <div role="status" aria-label="Loading the CV helper" className="flex max-w-3xl flex-col gap-4">
      <span className="sr-only">Loading the CV helper…</span>
      <div aria-hidden="true" className="shell-skeleton h-16 rounded-card-lg bg-hairline" />
      <div aria-hidden="true" className="shell-skeleton h-48 rounded-card-lg bg-hairline" />
    </div>
  );
}

export function CvHelperPage() {
  const pathname = usePathname();
  const param = useSearchParams().get("view");
  const view: View = (VIEWS as readonly string[]).includes(param ?? "") ? (param as View) : "hub";
  const consent = useAiConsent();
  const [results, setResults] = useState<{ improve?: AiCv; write?: AiCv; run: number }>({ run: 0 });
  const [rereading, setRereading] = useState(false);

  if (consent.isPending) return <Skeleton />;
  if (consent.isError) {
    return (
      <Card role="alert" className="flex max-w-3xl flex-col gap-4">
        <h1 className="text-headline font-semibold">We couldn’t load the CV helper</h1>
        <p className="text-ink-soft">Check your connection, then try again.</p>
        <Button className="self-start" onClick={() => void consent.refetch()}>
          Try again
        </Button>
      </Card>
    );
  }
  const c = consent.data;
  if (!c.available) {
    return (
      <>
        <NotAvailable
          checking={consent.isFetching}
          onCheck={() => {
            void consent.refetch();
          }}
        />
        {aiDemo ? <DemoControls demo={aiDemo} /> : null}
      </>
    );
  }
  if (!c.consented) return <ConsentScreen consent={c} />;
  if (rereading) return <ConsentScreen consent={c} renewal />;

  const back = (
    <Link href={pathname} className="press -ml-3 inline-flex min-h-touch items-center self-start rounded-pill px-3 font-semibold text-accent hover:bg-accent-tint">
      ← CV helper
    </Link>
  );
  const href = (v: View) => `${pathname}?view=${v}`;

  if (view === "review") {
    return (
      <div className="ai-screen flex max-w-3xl flex-col gap-4">
        {back}
        <ReviewView />
      </div>
    );
  }
  if (view === "improve") {
    return results.improve ? (
      <>
        <div className="ai-screen">{back}</div>
        <ResultView key={`i${results.run}`} cv={results.improve} onRestart={() => setResults((r) => ({ ...r, improve: undefined }))} />
      </>
    ) : (
      <div className="ai-screen flex max-w-3xl flex-col gap-4">
        {back}
        <Improve onResult={(cv) => setResults((r) => ({ ...r, improve: cv, run: r.run + 1 }))} />
      </div>
    );
  }
  if (view === "write") {
    return results.write ? (
      <>
        <div className="ai-screen">{back}</div>
        <ResultView key={`w${results.run}`} cv={results.write} onRestart={() => setResults((r) => ({ ...r, write: undefined }))} />
      </>
    ) : (
      <div className="ai-screen flex max-w-3xl flex-col gap-4">
        {back}
        <WriteForm onResult={(cv) => setResults((r) => ({ ...r, write: cv, run: r.run + 1 }))} />
      </div>
    );
  }

  return (
    <div className="ai-screen flex flex-col gap-6">
      <header className="flex max-w-3xl flex-col gap-2">
        <h1 className="text-display font-semibold">CV helper</h1>
        <p className="text-ink-soft">Get help with your CV. The helper only suggests: nothing changes on your profile unless you press Apply.</p>
      </header>
      {!c.summaries_consented ? <RenewalNotice onOpen={() => setRereading(true)} /> : null}
      <ul className="grid gap-4 md:grid-cols-3">
        <Entry href={href("review")} tone="blue" icon={<SearchIcon width={22} height={22} strokeWidth={2} />} title="Review my CV" text="See what to improve in the CV you uploaded, most important first." />
        <Entry href={href("improve")} tone="teal" icon={<FileIcon width={22} height={22} strokeWidth={2} />} title="Improve my CV" text="Get a cleaner version of your uploaded CV that you can edit and use." />
        <Entry href={href("write")} tone="violet" icon={<PlusIcon width={22} height={22} strokeWidth={2} />} title="Write my CV" text="No CV yet? Tell us about your jobs and we write one for you." />
      </ul>
      {aiDemo ? <DemoControls demo={aiDemo} /> : null}
    </div>
  );
}
