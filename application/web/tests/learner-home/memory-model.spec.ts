import { describe, expect, it, vi } from "vitest";

import { describeEvidence, evidenceRefs } from "@/features/learner-home/memory/evidence";
import { groupMemory } from "@/features/learner-home/memory/groups";
import type { MemoryFactView, MemoryNoteView } from "@/features/learner-home/memory/types";

function fact(over: Partial<MemoryFactView> & Pick<MemoryFactView, "id" | "category">): MemoryFactView {
  return {
    source: "user",
    text: `fact ${over.id}`,
    confidence: 1,
    user_confirmed: true,
    provenance: {},
    revision: 1,
    updated_at: "2026-11-01T10:00:00+00:00",
    ...over,
  };
}

function note(over: Partial<MemoryNoteView> & Pick<MemoryNoteView, "id">): MemoryNoteView {
  return {
    enrollment_id: "e1",
    text: `note ${over.id}`,
    sources: [],
    edited_by_user: false,
    revision: 1,
    updated_at: "2026-11-01T10:00:00+00:00",
    ...over,
  };
}

describe("groupMemory", () => {
  it("puts profile and scope under about, preferences under learning, the rest under lately", () => {
    const groups = groupMemory(
      [
        fact({ id: "p", category: "profile" }),
        fact({ id: "s", category: "scope" }),
        fact({ id: "f", category: "preferences" }),
        fact({ id: "r", category: "recent" }),
      ],
      [note({ id: "n" })],
    );
    expect(groups.about.map(item => item.id).sort()).toEqual(["p", "s"]);
    expect(groups.learning.map(item => item.id)).toEqual(["f"]);
    expect(groups.lately.facts.map(item => item.id)).toEqual(["r"]);
    expect(groups.lately.notes.map(item => item.id)).toEqual(["n"]);
  });

  it("orders each group newest first by the real timestamp, not the string", () => {
    const groups = groupMemory(
      [
        fact({ id: "old", category: "profile", updated_at: "2026-10-01T10:00:00+00:00" }),
        // 04:00Z is later than "mid" (01:00Z), but its string sorts before it.
        fact({ id: "new", category: "profile", updated_at: "2026-11-01T23:00:00-05:00" }),
        fact({ id: "mid", category: "profile", updated_at: "2026-11-02T01:00:00+00:00" }),
      ],
      [],
    );
    expect(groups.about.map(item => item.id)).toEqual(["new", "mid", "old"]);
  });

  it("returns empty groups for no memory", () => {
    expect(groupMemory([], [])).toEqual({
      about: [],
      learning: [],
      lately: { facts: [], notes: [] },
    });
  });
});

describe("describeEvidence", () => {
  const t = vi.fn((key: string, values?: Record<string, unknown>) =>
    values ? key.replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, name: string) => String(values[name] ?? "")) : key,
  );

  it("counts evidence by kind in a fixed order", () => {
    const line = describeEvidence(
      [
        { kind: "chat", id: "c1" },
        { kind: "attempt", id: "a1" },
        { kind: "attempt", id: "a2" },
        { kind: "attempt", id: "a3" },
        { kind: "chat", id: "c2" },
      ],
      t as never,
      "en",
    );
    expect(line).toBe("From 3 quiz attempts and 2 chat messages");
  });

  it("passes the count to the translator so plural forms resolve", () => {
    describeEvidence([{ kind: "evidence", id: "e1" }], t as never, "en");
    expect(t).toHaveBeenCalledWith("{{count}} lesson results", { count: 1 });
  });

  it("says nothing when there is nothing to cite", () => {
    expect(describeEvidence([], t as never, "en")).toBeNull();
  });
});

describe("evidenceRefs", () => {
  it("keeps well-formed references and drops anything else", () => {
    expect(
      evidenceRefs([
        { kind: "attempt", id: "a1" },
        { kind: "unknown", id: "x" },
        { kind: "chat" },
        "chat",
        null,
      ]),
    ).toEqual([{ kind: "attempt", id: "a1" }]);
    expect(evidenceRefs(undefined)).toEqual([]);
    expect(evidenceRefs({ kind: "chat", id: "c" })).toEqual([]);
  });
});
