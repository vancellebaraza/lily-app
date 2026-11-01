import { CV_MAX_BYTES, CV_TYPES } from "@/lib/api/types";

export const WRONG_TYPE_MESSAGE = "Only PDF and Word (.docx) files are allowed.";
export const TOO_BIG_MESSAGE = "The file must be 5 MB or smaller.";
export const EMPTY_FILE_MESSAGE = "That file is empty. Choose another one.";

export type CvCheck = { ok: true; contentType: string } | { ok: false; message: string };

/**
 * Checks a chosen file before anything is sent. The server checks again, so this is only to
 * save a wait. Some phones leave `file.type` empty, so the ending of the name is used too.
 */
export function checkCvFile(file: Pick<File, "name" | "type" | "size">): CvCheck {
  const name = file.name.toLowerCase();
  let contentType: string | null = null;
  if (file.type === CV_TYPES.pdf || (!file.type && name.endsWith(".pdf"))) contentType = CV_TYPES.pdf;
  else if (file.type === CV_TYPES.docx || (!file.type && name.endsWith(".docx"))) contentType = CV_TYPES.docx;
  if (!contentType) return { ok: false, message: WRONG_TYPE_MESSAGE };
  if (file.size === 0) return { ok: false, message: EMPTY_FILE_MESSAGE };
  if (file.size > CV_MAX_BYTES) return { ok: false, message: TOO_BIG_MESSAGE };
  return { ok: true, contentType };
}

/** 1536 becomes "1.5 KB". Sizes in the contract are in bytes. */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatAdded(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(date);
}

export function kindOf(filename: string): string {
  return filename.toLowerCase().endsWith(".docx") ? "Word" : "PDF";
}
