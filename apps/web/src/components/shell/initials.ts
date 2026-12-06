const segmenter =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

/** Splits text into the characters a person sees, so an emoji or an accented letter stays whole. */
export function graphemes(text: string): string[] {
  return segmenter ? Array.from(segmenter.segment(text), (part) => part.segment) : Array.from(text);
}

/** "Wanjiru Kamau" becomes "WK", "Madonna" becomes "M", "李 小龍" becomes "李小", an empty name becomes "?". */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const first = graphemes(words[0])[0] ?? "";
  const last = words.length > 1 ? (graphemes(words[words.length - 1])[0] ?? "") : "";
  return `${first}${last}`.toLocaleUpperCase();
}

/** The first word of the name, cut to `max` characters (with an ellipsis) so one very long word cannot take over a heading. */
export function firstNameOf(name: string, max = 24): string {
  const word = name.trim().split(/\s+/)[0] ?? "";
  const letters = graphemes(word);
  return letters.length > max ? `${letters.slice(0, max).join("")}…` : word;
}
