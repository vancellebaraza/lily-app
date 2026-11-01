import { describe, expect, it } from "vitest";
import { CV_MAX_BYTES, CV_TYPES } from "@/lib/api/types";
import { checkCvFile, formatAdded, formatSize, kindOf } from "./cv";

const file = (name: string, type: string, size = 1000) => ({ name, type, size });

describe("checkCvFile", () => {
  it("accepts a PDF and a Word file", () => {
    expect(checkCvFile(file("cv.pdf", CV_TYPES.pdf))).toEqual({ ok: true, contentType: CV_TYPES.pdf });
    expect(checkCvFile(file("cv.docx", CV_TYPES.docx))).toEqual({ ok: true, contentType: CV_TYPES.docx });
  });

  it("falls back to the file ending when the phone gives no type", () => {
    expect(checkCvFile(file("My CV.PDF", ""))).toEqual({ ok: true, contentType: CV_TYPES.pdf });
    expect(checkCvFile(file("cv.docx", ""))).toEqual({ ok: true, contentType: CV_TYPES.docx });
  });

  it("refuses other types and old .doc files", () => {
    const wrong = { ok: false, message: "Only PDF and Word (.docx) files are allowed." };
    expect(checkCvFile(file("photo.png", "image/png"))).toEqual(wrong);
    expect(checkCvFile(file("old.doc", "application/msword"))).toEqual(wrong);
    expect(checkCvFile(file("notes.txt", ""))).toEqual(wrong);
  });

  it("refuses an empty file and one over 5 MB, but allows exactly 5 MB", () => {
    expect(checkCvFile(file("a.pdf", CV_TYPES.pdf, 0))).toMatchObject({ ok: false });
    expect(checkCvFile(file("a.pdf", CV_TYPES.pdf, CV_MAX_BYTES + 1))).toEqual({
      ok: false,
      message: "The file must be 5 MB or smaller.",
    });
    expect(checkCvFile(file("a.pdf", CV_TYPES.pdf, CV_MAX_BYTES))).toMatchObject({ ok: true });
  });
});

describe("display helpers", () => {
  it("shows sizes in plain units", () => {
    expect(formatSize(500)).toBe("500 B");
    expect(formatSize(245 * 1024)).toBe("245 KB");
    expect(formatSize(1.5 * 1024 * 1024)).toBe("1.5 MB");
  });

  it("shows the date added and survives a bad date", () => {
    expect(formatAdded("2026-11-01T10:00:00Z")).toBe("1 Nov 2026");
    expect(formatAdded("nonsense")).toBe("");
  });

  it("names the kind from the file ending", () => {
    expect(kindOf("a.docx")).toBe("Word");
    expect(kindOf("a.pdf")).toBe("PDF");
  });
});
