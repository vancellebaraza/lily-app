import type { Decision } from "@/lib/api";

const look: Record<Decision, { label: string; cls: string }> = {
  pending: { label: "Waiting", cls: "bg-admin-warn-tint text-admin-warn" },
  approved: { label: "Approved", cls: "bg-success-tint text-success" },
  rejected: { label: "Rejected", cls: "bg-danger-tint text-danger" },
};

/** Words, not only a colour, so the status never depends on seeing the colour. */
export function StatusBadge({ status }: { status: Decision }) {
  const { label, cls } = look[status];
  return <span className={`inline-flex shrink-0 items-center rounded-pill px-2.5 py-0.5 text-[0.8125rem] font-semibold ${cls}`}>{label}</span>;
}
