/**
 * The buttons and memory notes a turn produced: an `app.open` target the agent offered, and the
 * facts it kept. They arrive as events while the turn runs and come back in the stored thread, so
 * both read through here and draw the same way.
 */

import type { TargetKind } from "./proposal";

/** A course or path the agent offered a button to. */
export interface ChatNavigation {
  kind: TargetKind;
  id: string;
  title: string;
}

/** One fact the learner's memory kept from a turn. */
export interface ChatRemembered {
  category: string;
  text: string;
}

const MAX_TITLE = 200;
const MAX_NAVIGATIONS = 5;
const MAX_FACTS = 5;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** One `navigate` event, or null when it does not name a course or path. */
export function readNavigation(payload: unknown): ChatNavigation | null {
  const value = record(payload);
  if (!value) return null;
  const kind = value.kind === "course" || value.kind === "path" ? value.kind : null;
  const id = typeof value.id === "string" ? value.id.trim() : "";
  if (!kind || !id) return null;
  const title = typeof value.title === "string" ? value.title.trim().slice(0, MAX_TITLE) : "";
  return { kind, id, title };
}

/** The navigations a stored turn carries, in order, without the malformed ones. */
export function readNavigations(items: unknown): ChatNavigation[] {
  if (!Array.isArray(items)) return [];
  const found: ChatNavigation[] = [];
  for (const item of items) {
    const navigation = readNavigation(item);
    if (
      navigation &&
      !found.some(known => known.kind === navigation.kind && known.id === navigation.id)
    ) {
      found.push(navigation);
    }
    if (found.length >= MAX_NAVIGATIONS) break;
  }
  return found;
}

/** The facts a `remembered` event or a stored turn carries; empty when there are none to show. */
export function readRemembered(items: unknown): ChatRemembered[] {
  if (!Array.isArray(items)) return [];
  const facts: ChatRemembered[] = [];
  for (const item of items) {
    const fact = record(item);
    const text = typeof fact?.text === "string" ? fact.text.trim() : "";
    if (!text) continue;
    const category = typeof fact?.category === "string" ? fact.category : "";
    facts.push({ category, text: text.slice(0, 300) });
    if (facts.length >= MAX_FACTS) break;
  }
  return facts;
}
