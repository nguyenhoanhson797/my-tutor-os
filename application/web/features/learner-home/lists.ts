/**
 * "A, B and C" in the learner's language. English uses the British pattern (no comma
 * before "and") so a sentence reads the same as the copy written for it.
 */
export function formatList(parts: string[], locale = "en"): string {
  try {
    return new Intl.ListFormat(locale === "en" ? "en-GB" : locale, {
      style: "long",
      type: "conjunction",
    }).format(parts);
  } catch {
    return parts.join(", ");
  }
}
