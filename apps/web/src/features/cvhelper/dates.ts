const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

export type ParsedDates = {
  start: string;
  end: string;
  /** Only years were given, so the month was filled in and the seeker should check it. */
  approx: boolean;
};

const TOKEN =
  /(\d{4})-(\d{2})(?:-\d{2})?|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{4})|\b(\d{1,2})\/(\d{4})|\b(\d{4})\b/gi;

/**
 * Reads the free-text dates the AI writes ("Mar 2021 to Present", "2019 - 2022", "2021-03 to 2023-06")
 * into ISO dates for the profile. The first date is the start, the second the end, and "present" or
 * "now" means no end. Anything it cannot read comes back empty, so the seeker picks the date. It never
 * guesses a date that was not written: a year alone becomes January (start) or December (end) and is
 * marked `approx` so the screen asks the seeker to check it.
 */
export function parseDates(text: string): ParsedDates {
  const found: { iso: string; yearOnly: boolean }[] = [];
  for (const match of text.matchAll(TOKEN)) {
    const [, y1, m1, mon, y2, m3, y3, y4] = match;
    if (y1) found.push({ iso: `${y1}-${m1}-01`, yearOnly: false });
    else if (mon) found.push({ iso: `${y2}-${String(MONTHS.indexOf(mon.toLowerCase()) + 1).padStart(2, "0")}-01`, yearOnly: false });
    else if (m3) found.push({ iso: `${y3}-${m3.padStart(2, "0")}-01`, yearOnly: false });
    else if (y4) found.push({ iso: `${y4}-01-01`, yearOnly: true });
  }
  const valid = found.filter(({ iso }) => /^\d{4}-(0[1-9]|1[0-2])-01$/.test(iso) && Number(iso.slice(0, 4)) >= 1950);
  const start = valid[0];
  if (!start) return { start: "", end: "", approx: false };
  const ongoing = /present|now|current|to date|today/i.test(text);
  let end = ongoing ? undefined : valid[1];
  let approx = start.yearOnly;
  if (end?.yearOnly) {
    end = { iso: `${end.iso.slice(0, 4)}-12-01`, yearOnly: true };
    approx = true;
  }
  if (end && end.iso < start.iso) end = undefined;
  return { start: start.iso, end: end?.iso ?? "", approx };
}
