import { describe, expect, it, vi } from "vitest";
import type { AuditEntry, AuditPage } from "@/lib/api";
import { actionInfo, auditSentence, dateBounds, filtersToQuery, loadAllAudit, loadAuditPage, resolveActor, targetLabel, type FetchAudit } from "./audit";

/** A fake server: `n` entries, one a day going back from 30 Nov 2026 at noon, paged by offset like the real one. */
function server(n: number) {
  const rows: AuditEntry[] = Array.from({ length: n }, (_, i) => ({
    id: n - i,
    action: i % 2 ? "approval.approve" : "admin.disable",
    actor_id: "a",
    actor_email: "admin@lily.test",
    target_type: "user",
    target_id: `t${i}`,
    target_email: null,
    created_at: new Date(Date.UTC(2026, 10, 30, 12) - i * 86_400_000).toISOString(),
  }));
  const fetchPage = vi.fn<FetchAudit>(async ({ cursor, limit, action }) => {
    const list = action ? rows.filter((r) => r.action === action) : rows;
    const skip = cursor ? Number(cursor) : 0;
    const page: AuditPage = { items: list.slice(skip, skip + limit), next_cursor: skip + limit < list.length ? String(skip + limit) : null };
    return page;
  });
  return { rows, fetchPage };
}
const day = (e: AuditEntry) => e.created_at.slice(0, 10);

describe("audit log helpers", () => {
  it("pages 50 at a time with the server's cursor", async () => {
    const { fetchPage } = server(120);
    const one = await loadAuditPage(fetchPage, { cursor: null });
    expect(one.items).toHaveLength(50);
    expect(one.next).toBe("50");
    const three = await loadAuditPage(fetchPage, { cursor: "100" });
    expect(three.items).toHaveLength(20);
    expect(three.next).toBeNull();
  });

  it("keeps only the date range, and the next page starts right after the last entry shown", async () => {
    const { fetchPage } = server(200);
    // 30 Nov back to 1 Oct is 61 days.
    const first = await loadAuditPage(fetchPage, { cursor: null, from: "2026-10-01", to: "2026-11-30", want: 50 });
    expect(first.items).toHaveLength(50);
    expect(day(first.items[0])).toBe("2026-11-30");
    const second = await loadAuditPage(fetchPage, { cursor: first.next, from: "2026-10-01", to: "2026-11-30", want: 50 });
    expect(second.items).toHaveLength(11);
    expect(day(second.items.at(-1)!)).toBe("2026-10-01");
    expect(second.next).toBeNull(); // it met an older entry and stopped
    const ids = new Set([...first.items, ...second.items].map((e) => e.id));
    expect(ids.size).toBe(61);
  });

  it("skips entries newer than the To date", async () => {
    const { fetchPage } = server(60);
    const page = await loadAuditPage(fetchPage, { cursor: null, to: "2026-11-20" });
    expect(day(page.items[0])).toBe("2026-11-20");
    expect(page.items.every((e) => day(e) <= "2026-11-20")).toBe(true);
  });

  it("passes the action filter to the server", async () => {
    const { fetchPage } = server(40);
    const page = await loadAuditPage(fetchPage, { cursor: null, action: "approval.approve" });
    expect(fetchPage).toHaveBeenCalledWith(expect.objectContaining({ action: "approval.approve" }));
    expect(page.items.every((e) => e.action === "approval.approve")).toBe(true);
  });

  it("reads everything for the report, up to a cap", async () => {
    const { fetchPage } = server(250);
    const all = await loadAllAudit(fetchPage, {});
    expect(all.items).toHaveLength(250);
    expect(all.capped).toBe(false);
    const capped = await loadAllAudit(fetchPage, { cap: 120 });
    expect(capped.items).toHaveLength(120);
    expect(capped.capped).toBe(true);
  });

  it("matches the person typed in 'who did it'", () => {
    const people = [
      { id: "1", email: "admin@lily.test", full_name: "Apptitude Admin" },
      { id: "2", email: "njeri.admin@lily.test", full_name: "Njeri Wambui" },
    ];
    expect(resolveActor("", people)).toEqual({ kind: "any" });
    expect(resolveActor("ADMIN@lily.test", people)).toEqual({ kind: "one", id: "1", email: "admin@lily.test" });
    expect(resolveActor("njeri", people)).toEqual({ kind: "one", id: "2", email: "njeri.admin@lily.test" });
    expect(resolveActor("admin", people)).toEqual({ kind: "many", count: 2 });
    expect(resolveActor("zzz", people)).toEqual({ kind: "none" });
  });

  it("words: pills, sentences, targets, dates and the report link", () => {
    expect(actionInfo("approval.reject")).toMatchObject({ label: "Employer rejected", tone: "danger" });
    expect(actionInfo("something.new").label).toBe("something.new");
    const entry: AuditEntry = { id: 1, action: "approval.approve", actor_id: "a", actor_email: "admin@lily.test", target_type: "user", target_id: "u", target_email: "e@x.test", created_at: "2026-11-01T00:00:00Z" };
    expect(auditSentence(entry)).toBe("admin@lily.test approved the employer e@x.test");
    expect(targetLabel({ ...entry, target_email: null, target_type: "payment", target_id: "0000abc123" })).toBe("A payment (abc123)");
    const { min, max } = dateBounds("2026-11-01", "2026-11-01");
    expect(max - min).toBe(86_400_000 - 1);
    expect(filtersToQuery({ action: "admin.create", actor: "", from: "2026-11-01", to: "" })).toBe("?action=admin.create&from=2026-11-01");
    expect(filtersToQuery({ action: "", actor: "", from: "", to: "" })).toBe("");
  });
});
