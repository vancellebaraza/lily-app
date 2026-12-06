import type { JobStatus } from "@/lib/api";
import { STATUS_LABEL } from "./schema";

const look: Record<JobStatus, string> = {
  draft: "bg-hairline text-ink",
  open: "bg-success-tint text-success",
  closed: "bg-danger-tint text-danger",
};

/** Words, not only a colour, so the status never depends on seeing the colour. The API says "open"; people read "Published". */
export function StatusBadge({ status }: { status: JobStatus }) {
  return <span className={`inline-flex shrink-0 items-center rounded-pill px-2.5 py-0.5 text-[0.8125rem] font-semibold ${look[status]}`}>{STATUS_LABEL[status]}</span>;
}
