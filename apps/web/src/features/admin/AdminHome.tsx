"use client";

import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { useSession } from "@/features/auth/session";
import { formatCount, formatDate } from "@/lib/format";
import { useReviewCount } from "@/features/adminpayments/useAdminPayments";
import { StatusBadge } from "./StatusBadge";
import { companyName, SEEKER_COUNT_AVAILABLE, useApprovals, useSeekerCount, useUnlockCount } from "./useAdmin";

/** How many waiting employers the home lists. The rest are one click away. */
const RECENT = 5;

type Tile = {
  label: string;
  /** What the number counts, for the line under it. */
  hint: string;
  state: "loading" | "error" | "unavailable" | "ready";
  value?: string;
  retry?: () => void;
  /** The waiting tile is the one that needs the admin, so it gets the accent. */
  highlight?: boolean;
};

function StatTile({ tile }: { tile: Tile }) {
  const { label, hint, state, value, retry, highlight } = tile;
  return (
    <li className="flex min-w-0 flex-col gap-1 px-5 py-4">
      <p className="text-[0.75rem] font-semibold tracking-wider text-ink-soft uppercase">{label}</p>
      {state === "loading" ? (
        <>
          <span role="status" className="sr-only">
            Loading {label.toLowerCase()}
          </span>
          <span aria-hidden="true" className="shell-skeleton my-1 block h-9 w-20 rounded-control bg-hairline" />
        </>
      ) : state === "error" ? (
        <div role="alert" className="flex flex-col items-start gap-1">
          <p className="text-small text-danger">Couldn’t load this.</p>
          <button type="button" onClick={retry} className="press min-h-touch rounded-pill px-3 text-small font-semibold text-accent hover:bg-accent-tint">
            Try again
          </button>
        </div>
      ) : state === "unavailable" ? (
        <p className="py-1 text-small text-ink-soft">Not available yet</p>
      ) : (
        <p className={`text-[2.25rem] leading-tight font-semibold tabular-nums ${highlight ? "text-accent" : "text-ink"}`}>{value}</p>
      )}
      <p className="text-small text-ink-soft">{hint}</p>
    </li>
  );
}

function RecentRow({ approval }: { approval: Parameters<typeof companyName>[0] }) {
  return (
    <li>
      <Link
        href={`/admin/approvals?id=${encodeURIComponent(approval.user_id)}`}
        className="press flex min-h-touch items-center gap-3 px-5 py-3 transition-colors duration-(--motion-duration) ease-press hover:bg-accent-tint/60"
      >
        <span className="min-w-0 flex-1">
          <span dir="auto" className="block truncate font-semibold">
            {companyName(approval)}
          </span>
          <span dir="auto" className="block truncate text-small text-ink-soft">
            {approval.full_name} · {formatDate(approval.created_at)}
          </span>
        </span>
        <StatusBadge status={approval.status} />
      </Link>
    </li>
  );
}

/**
 * The admin home: four counts in one strip, then the employers who have waited for approval most
 * recently. Every number comes from the API (or the mock): nothing is invented, and a number that the
 * backend cannot give yet says so instead of showing zero.
 */
export function AdminHome() {
  const { user } = useSession();
  const pending = useApprovals("pending");
  const approved = useApprovals("approved");
  const seekers = useSeekerCount();
  const unlocks = useUnlockCount();
  const review = useReviewCount();
  if (!user) return null;

  const counted = (q: { isPending: boolean; isError: boolean; data?: { items: unknown[]; capped: boolean }; refetch: () => unknown }) =>
    q.isPending
      ? ({ state: "loading" } as const)
      : q.isError
        ? ({ state: "error", retry: () => void q.refetch() } as const)
        : ({ state: "ready", value: formatCount(q.data!.items.length, q.data!.capped) } as const);

  const tiles: Tile[] = [
    { label: "Waiting for approval", hint: "Employers to review", highlight: true, ...counted(pending) },
    { label: "Approved employers", hint: "Can post jobs and search", ...counted(approved) },
    {
      label: "Job seekers",
      hint: "Registered accounts",
      ...(!SEEKER_COUNT_AVAILABLE
        ? ({ state: "unavailable" } as const)
        : seekers.isPending
          ? ({ state: "loading" } as const)
          : seekers.isError
            ? ({ state: "error", retry: () => void seekers.refetch() } as const)
            : ({ state: "ready", value: formatCount(seekers.data.count, seekers.data.capped) } as const)),
    },
    {
      label: "Contact unlocks",
      hint: "Paid by employers",
      ...(unlocks.isPending
        ? ({ state: "loading" } as const)
        : unlocks.isError
          ? ({ state: "error", retry: () => void unlocks.refetch() } as const)
          : ({ state: "ready", value: formatCount(unlocks.data.count, unlocks.data.capped) } as const)),
    },
  ];

  const waiting = pending.data?.items ?? [];

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display font-semibold">Overview</h1>
        <p className="text-ink-soft">Hello, {user.full_name}. Here is where Apptitude stands today.</p>
      </header>

      <section aria-label="Totals">
        <ul className="grid grid-cols-1 divide-y divide-hairline overflow-hidden rounded-card-lg border border-card-edge bg-surface sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x [&>li]:sm:border-b [&>li]:sm:border-hairline lg:[&>li]:border-b-0">
          {tiles.map((tile) => (
            <StatTile key={tile.label} tile={tile} />
          ))}
        </ul>
      </section>

      <section aria-labelledby="review-title" className="overflow-hidden rounded-card-lg border border-card-edge bg-surface">
        <Link
          href="/admin/payments?status=needs_review"
          className="press flex min-h-touch items-center gap-3 px-5 py-4 transition-colors duration-(--motion-duration) ease-press hover:bg-accent-tint/60"
        >
          <span className="min-w-0 flex-1">
            <span id="review-title" className="block text-headline font-semibold">
              Payments to review
            </span>
            <span className="block text-small text-ink-soft">
              {review.isPending
                ? "Counting…"
                : review.isError
                  ? "We couldn’t count them. Open the Payments page to look."
                  : review.data === 0
                    ? "None are held. Every confirmed payment matched."
                    : "Held because the money confirmed does not match what we expected."}
            </span>
          </span>
          {review.isSuccess ? (
            <span className={`shrink-0 text-[2.25rem] leading-tight font-semibold tabular-nums ${review.data > 0 ? "text-admin-warn" : "text-ink"}`}>{review.data}</span>
          ) : null}
        </Link>
      </section>

      <section aria-labelledby="recent-title" className="overflow-hidden rounded-card-lg border border-card-edge bg-surface">
        <div className="flex items-center justify-between gap-3 border-b border-hairline px-5 py-4">
          <h2 id="recent-title" className="text-headline font-semibold">
            Waiting for approval
          </h2>
          <Link href="/admin/approvals" className="press inline-flex min-h-touch items-center rounded-pill px-3 font-semibold text-accent hover:bg-accent-tint">
            See all
          </Link>
        </div>
        {pending.isPending ? (
          <div role="status" aria-label="Loading waiting employers" className="flex flex-col gap-3 p-5">
            <span className="sr-only">Loading waiting employers…</span>
            {[0, 1, 2].map((n) => (
              <div key={n} aria-hidden="true" className="shell-skeleton h-12 rounded-control bg-hairline" />
            ))}
          </div>
        ) : pending.isError ? (
          <div role="alert" className="flex flex-col items-start gap-3 p-5">
            <p className="text-ink-soft">We couldn’t load the employers who are waiting. Check your connection, then try again.</p>
            <Button onClick={() => void pending.refetch()}>Try again</Button>
          </div>
        ) : waiting.length === 0 ? (
          <div className="flex flex-col gap-1 p-5">
            <p className="font-semibold">No employers are waiting</p>
            <p className="text-ink-soft">New employer sign-ups will show up here for you to approve.</p>
          </div>
        ) : (
          <ul className="divide-y divide-hairline">
            {waiting.slice(0, RECENT).map((approval) => (
              <RecentRow key={approval.user_id} approval={approval} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
