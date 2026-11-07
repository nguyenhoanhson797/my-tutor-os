import type { TFunction } from "i18next";

import { formatList } from "../lists";
import type { EvidenceKind, EvidenceRef } from "./types";

const ORDER: readonly EvidenceKind[] = ["attempt", "evidence", "activity", "chat"];

function isRef(value: unknown): value is EvidenceRef {
  if (!value || typeof value !== "object") return false;
  const ref = value as Record<string, unknown>;
  return (
    typeof ref.id === "string" &&
    typeof ref.kind === "string" &&
    (ORDER as readonly string[]).includes(ref.kind)
  );
}

/** The evidence list of a noticed fact (`provenance.evidence`) or a note (`sources`). */
export function evidenceRefs(value: unknown): EvidenceRef[] {
  return Array.isArray(value) ? value.filter(isRef) : [];
}

/**
 * One line that says what a noticed item rests on, e.g. "From 3 quiz attempts and 2 chat
 * messages". Returns null when there is nothing to cite, so the caller shows no line
 * rather than an empty claim.
 */
export function describeEvidence(
  refs: EvidenceRef[],
  t: TFunction,
  locale = "en",
): string | null {
  const counts = new Map<EvidenceKind, number>();
  for (const ref of refs) counts.set(ref.kind, (counts.get(ref.kind) ?? 0) + 1);
  const parts: string[] = [];
  for (const kind of ORDER) {
    const count = counts.get(kind);
    if (!count) continue;
    if (kind === "attempt") parts.push(t("{{count}} quiz attempts", { count }));
    else if (kind === "evidence") parts.push(t("{{count}} lesson results", { count }));
    else if (kind === "activity") parts.push(t("{{count}} study activities", { count }));
    else parts.push(t("{{count}} chat messages", { count }));
  }
  if (!parts.length) return null;
  return t("From {{items}}", { items: formatList(parts, locale) });
}
