import { describe, expect, it } from "vitest";
import { bucketDays, chartable, employersSentence, firstNameOf, greetingFor, paymentsInPeriod, paymentsSentence, percentOf, shareRows, signupsSentence } from "./overview";

const day = (d: string, seekers: number, employers = 0) => ({ day: d, seekers, employers });

describe("superadmin overview helpers", () => {
  it("greets by Nairobi time", () => {
    expect(greetingFor(new Date("2026-12-03T06:00:00Z"))).toBe("Good morning"); // 09:00 EAT
    expect(greetingFor(new Date("2026-12-03T11:00:00Z"))).toBe("Good afternoon"); // 14:00
    expect(greetingFor(new Date("2026-12-03T15:00:00Z"))).toBe("Good evening"); // 18:00
    expect(firstNameOf("amina otieno")).toBe("Amina");
    expect(firstNameOf("")).toBeNull();
  });

  it("percentages never read 0% for something or 100% for less than all", () => {
    expect(percentOf(0, 10)).toBe(0);
    expect(percentOf(1, 1000)).toBe(1);
    expect(percentOf(999, 1000)).toBe(99);
    expect(percentOf(5, 0)).toBe(0);
    const rows = shareRows([{ key: "a", label: "A", count: 1 }, { key: "b", label: "B", count: 3 }]);
    expect(rows.map((r) => [r.share, r.percent])).toEqual([[0.25, 25], [0.75, 75]]);
  });

  it("says the plain sentence under each chart", () => {
    expect(employersSentence(4, 1, 1)).toBe("4 of 6 employers are waiting for approval.");
    expect(employersSentence(0, 2, 0)).toBe("No employer is waiting for approval. 2 employers are approved.");
    expect(employersSentence(0, 0, 0)).toBe("No employers have signed up yet.");
    expect(signupsSentence(60, 6, 30)).toBe("66 new accounts in the last 30 days: 60 job seekers and 6 employers.");
    expect(paymentsSentence(shareRows([{ key: "paid", label: "Paid", count: 1 }, { key: "failed", label: "Failed", count: 2 }]), 90)).toBe(
      "1 of 3 payments started in the last 90 days was paid (33%).",
    );
  });

  it("keeps only payments started inside the period", () => {
    const now = Date.parse("2026-12-03T12:00:00Z");
    const p = (created_at: string) => ({ created_at }) as never;
    expect(paymentsInPeriod([p("2026-12-01T00:00:00Z"), p("2026-10-01T00:00:00Z")], 30, now)).toHaveLength(1);
  });

  it("needs three days with sign-ups, and groups a year into weekly bars", () => {
    expect(chartable([day("2026-12-01", 1), day("2026-12-02", 1)], "all")).toBe(false);
    expect(chartable([day("2026-12-01", 1), day("2026-12-02", 0, 1), day("2026-12-03", 2)], "all")).toBe(true);
    expect(chartable([day("2026-12-01", 1), day("2026-12-02", 0, 1), day("2026-12-03", 2)], "employers")).toBe(false);
    const year = Array.from({ length: 365 }, (_, i) => day(`d${i}`, 1));
    const bars = bucketDays(year, "all");
    expect(bars.length).toBeLessThanOrEqual(53);
    expect(bars.reduce((n, b) => n + b.count, 0)).toBe(365);
  });
});
