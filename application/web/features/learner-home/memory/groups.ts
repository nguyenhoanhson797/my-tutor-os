import type { MemoryFactView, MemoryGroups, MemoryNoteView } from "./types";

function timeOf(value: string): number {
  const time = Date.parse(value);
  return Number.isNaN(time) ? 0 : time;
}

function newestFirst<T extends { updated_at: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => timeOf(b.updated_at) - timeOf(a.updated_at));
}

/**
 * The three groups the page shows: facts about the learner (profile and scope),
 * how they like to learn, and what the agent noticed lately (recent facts plus
 * course notes). Newest first inside each group.
 */
export function groupMemory(facts: MemoryFactView[], notes: MemoryNoteView[]): MemoryGroups {
  return {
    about: newestFirst(facts.filter(fact => fact.category === "profile" || fact.category === "scope")),
    learning: newestFirst(facts.filter(fact => fact.category === "preferences")),
    lately: {
      facts: newestFirst(facts.filter(fact => fact.category === "recent")),
      notes: newestFirst(notes),
    },
  };
}
