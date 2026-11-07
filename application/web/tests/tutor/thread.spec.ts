import { describe, expect, it } from "vitest";

import type { LearnerBlock } from "@/features/platform/contracts";
import {
  buildThread,
  chipsFor,
  initialCursor,
  nextCursor,
  shouldAdapt,
  shouldOpenWithTutor,
  type StoredTurn,
  type ThreadItem,
} from "@/features/tutor/thread";

const make = (id: string, type: string, data: Record<string, unknown> = {}) =>
  ({ id, type, schemaVersion: 1, data }) as unknown as LearnerBlock;

const h1 = make("h1", "heading", { text: "Angles", level: 2 });
const t1 = make("t1", "rich_text", { markdown: "Two angles add up." });
const q1 = make("q1", "quiz.true_false", { prompt: "True?" });
const h2 = make("h2", "heading", { text: "Triangles", level: 2 });
const h3 = make("h3", "heading", { text: "Proof", level: 3 });
const t2 = make("t2", "rich_text", { markdown: "Triangles have three sides." });
const f1 = make("f1", "flashcards", { cards: [] });
const r1 = make("r1", "reflection", { prompt: "What stuck?" });
const lesson = [h1, t1, q1, h2, h3, t2, f1, r1];

const turn = (taskId: string, anchorBlockId: string | null, createdAt: string, extra = {}): StoredTurn => ({
  taskId,
  anchorBlockId,
  message: `message ${taskId}`,
  reply: `reply ${taskId}`,
  remembered: [],
  turn: "chat",
  createdAt,
  ...extra,
});

const build = (input: Omit<Parameters<typeof buildThread>[0], "resumed"> & { resumed?: boolean }) =>
  buildThread({ resumed: false, ...input });

const keys = (items: ThreadItem[]) => items.map(item => item.key);

describe("initialCursor", () => {
  it("opens at the resume block", () => {
    expect(initialCursor(lesson, ["h1"], "t2")).toBe(5);
  });

  it("falls back to the last completed block when the resume block is missing or unknown", () => {
    expect(initialCursor(lesson, ["h1", "t1", "h2"], null)).toBe(3);
    expect(initialCursor(lesson, ["h1", "t1"], undefined)).toBe(1);
    expect(initialCursor(lesson, ["h1", "t1"], "gone")).toBe(1);
  });

  it("starts before the first block when nothing was read", () => {
    expect(initialCursor(lesson, [], null)).toBe(-1);
    expect(initialCursor(lesson, ["not-in-lesson"], "gone")).toBe(-1);
  });

  it("gives -1 for a lesson without blocks", () => {
    expect(initialCursor([], ["h1"], "h1")).toBe(-1);
  });
});

describe("nextCursor", () => {
  it("reveals the next block that is not a heading, with the headings before it", () => {
    expect(nextCursor(lesson, -1)).toBe(1);
    expect(nextCursor(lesson, 1)).toBe(2);
    expect(nextCursor(lesson, 2)).toBe(5);
    expect(nextCursor(lesson, 5)).toBe(6);
  });

  it("stops at the last block and never passes it", () => {
    expect(nextCursor(lesson, 7)).toBe(7);
    expect(nextCursor(lesson, 99)).toBe(7);
    expect(nextCursor([t1], 0)).toBe(0);
  });

  it("ends on a trailing heading when no block follows it", () => {
    expect(nextCursor([t1, h2], 0)).toBe(1);
  });

  it("gives -1 for a lesson without blocks", () => {
    expect(nextCursor([], -1)).toBe(-1);
  });
});

describe("buildThread", () => {
  it("starts with the opener and counts sections and questions from the lesson", () => {
    const [opener] = build({ title: "Geometry", blocks: lesson, cursor: -1, turns: [] });
    expect(opener).toEqual({
      kind: "opener",
      key: "opener",
      title: "Geometry",
      sections: 3,
      questions: 1,
      resumed: false,
    });
  });

  it("counts at least one section when a lesson has blocks but no headings", () => {
    const [opener] = build({ title: "Plain", blocks: [t1, q1], cursor: -1, turns: [] });
    expect(opener).toMatchObject({ sections: 1, questions: 1 });
  });

  it("shows headings as labels and quiz, flashcards and reflection blocks as cards", () => {
    const items = build({ title: "T", blocks: lesson, cursor: 7, turns: [] });
    expect(items.filter(item => item.kind === "label").map(item => item.key)).toEqual([
      "label-h1",
      "label-h2",
      "label-h3",
    ]);
    const cards = items.filter(item => item.kind === "block" && item.card).map(item => item.key);
    expect(cards).toEqual(["block-q1", "block-f1", "block-r1"]);
    const plain = items.find(item => item.key === "block-t1");
    expect(plain).toMatchObject({ kind: "block", card: false });
    expect(items.find(item => item.key === "label-h1")).toMatchObject({ text: "Angles" });
  });

  it("leaves out blocks after the cursor and shows the closing only at the last block", () => {
    const early = build({ title: "T", blocks: lesson, cursor: 2, turns: [] });
    expect(keys(early)).toEqual(["opener", "label-h1", "block-t1", "block-q1"]);
    const done = build({ title: "T", blocks: lesson, cursor: 7, turns: [] });
    expect(keys(done).at(-1)).toBe("closing");
    expect(keys(done)).toHaveLength(lesson.length + 2);
  });

  it("marks the thread as resumed only when told the learner arrived part-way", () => {
    const [arrived] = build({ title: "T", blocks: lesson, cursor: 3, turns: [], resumed: true });
    expect(arrived).toMatchObject({ resumed: true });
    // Stepping forward from the start moves the cursor but does not make the thread a resumed one.
    const [stepped] = build({ title: "T", blocks: lesson, cursor: 3, turns: [] });
    expect(stepped).toMatchObject({ resumed: false });
  });

  it("places a turn right after its anchor block, in time order for the same anchor", () => {
    const items = build({
      title: "T",
      blocks: lesson,
      cursor: 2,
      turns: [
        turn("late", "t1", "2026-11-07T10:05:00Z"),
        turn("early", "t1", "2026-11-07T10:01:00Z"),
        turn("on-quiz", "q1", "2026-11-07T10:03:00Z", { turn: "adapt" }),
      ],
    });
    expect(keys(items)).toEqual([
      "opener",
      "label-h1",
      "block-t1",
      "turn-early",
      "turn-late",
      "block-q1",
      "turn-on-quiz",
    ]);
  });

  it("puts a turn without a revealed anchor at the end", () => {
    const items = build({
      title: "T",
      blocks: lesson,
      cursor: 1,
      turns: [
        turn("none", null, "2026-11-07T10:01:00Z"),
        turn("ahead", "r1", "2026-11-07T10:02:00Z"),
        turn("unknown", "gone", "2026-11-07T10:03:00Z"),
      ],
    });
    expect(keys(items)).toEqual([
      "opener",
      "label-h1",
      "block-t1",
      "turn-none",
      "turn-ahead",
      "turn-unknown",
    ]);
  });

  it("gives the opener and the closing for a lesson without blocks", () => {
    const items = build({ title: "Empty", blocks: [], cursor: -1, turns: [] });
    expect(keys(items)).toEqual(["opener", "closing"]);
    expect(items[0]).toMatchObject({ sections: 0, questions: 0, resumed: false });
  });
});

describe("chipsFor", () => {
  const base = { agentAvailable: true, blocks: lesson, busy: false, failed: false };

  it("offers Start before the first block", () => {
    expect(chipsFor({ ...base, lead: "kick_off_each_lesson", cursor: -1 })).toEqual(["start"]);
    expect(chipsFor({ ...base, lead: "only_when_asked", cursor: -1, agentAvailable: false })).toEqual([
      "start",
    ]);
  });

  it("offers Next and both model chips online at the levels where the tutor leads", () => {
    const expected = ["next", "explain_differently", "show_example"];
    expect(chipsFor({ ...base, lead: "lead_every_section", cursor: 1 })).toEqual(expected);
    expect(chipsFor({ ...base, lead: "kick_off_each_lesson", cursor: 1 })).toEqual(expected);
  });

  it("offers only Next when the learner asks for the tutor", () => {
    expect(chipsFor({ ...base, lead: "only_when_asked", cursor: 1 })).toEqual(["next"]);
  });

  it("never offers model chips while the tutor is offline", () => {
    expect(
      chipsFor({ ...base, lead: "lead_every_section", cursor: 1, agentAvailable: false }),
    ).toEqual(["next"]);
  });

  it("has no Next at the last block", () => {
    expect(chipsFor({ ...base, lead: "kick_off_each_lesson", cursor: 7 })).toEqual([
      "explain_differently",
      "show_example",
    ]);
    expect(
      chipsFor({ ...base, lead: "only_when_asked", cursor: 7, agentAvailable: false }),
    ).toEqual([]);
  });

  it("puts Try again first after a failed turn", () => {
    expect(chipsFor({ ...base, lead: "kick_off_each_lesson", cursor: 1, failed: true })[0]).toBe(
      "try_again",
    );
  });

  it("offers nothing while a step or a turn is running", () => {
    expect(chipsFor({ ...base, lead: "kick_off_each_lesson", cursor: 1, busy: true })).toEqual([]);
    expect(
      chipsFor({ ...base, lead: "kick_off_each_lesson", cursor: 1, busy: true, failed: true }),
    ).toEqual([]);
  });

  it("offers nothing for a lesson without blocks", () => {
    expect(chipsFor({ ...base, lead: "kick_off_each_lesson", blocks: [], cursor: -1 })).toEqual([]);
  });
});

describe("shouldAdapt", () => {
  const base = {
    lead: "lead_every_section" as const,
    agentAvailable: true,
    passed: false,
    blockId: "q1",
    turns: [] as StoredTurn[],
  };

  it("is true for a failed question at the every-section level", () => {
    expect(shouldAdapt(base)).toBe(true);
  });

  it("is false for a passed question, an offline tutor and the other levels", () => {
    expect(shouldAdapt({ ...base, passed: true })).toBe(false);
    expect(shouldAdapt({ ...base, agentAvailable: false })).toBe(false);
    expect(shouldAdapt({ ...base, lead: "kick_off_each_lesson" })).toBe(false);
    expect(shouldAdapt({ ...base, lead: "only_when_asked" })).toBe(false);
  });

  it("is false once an adapt turn is stored for that block, and true for another block", () => {
    const stored = [turn("a", "q1", "2026-11-07T10:00:00Z", { turn: "adapt" })];
    expect(shouldAdapt({ ...base, turns: stored })).toBe(false);
    expect(shouldAdapt({ ...base, turns: stored, blockId: "q2" })).toBe(true);
    expect(shouldAdapt({ ...base, turns: [turn("c", "q1", "2026-11-07T10:00:00Z")] })).toBe(true);
  });
});

describe("shouldOpenWithTutor", () => {
  const base = { lead: "kick_off_each_lesson" as const, agentAvailable: true, turns: [] as StoredTurn[] };

  it("is true at the kick-off level, online, with no stored turns", () => {
    expect(shouldOpenWithTutor(base)).toBe(true);
  });

  it("is false with stored turns, offline, or at the other levels", () => {
    expect(shouldOpenWithTutor({ ...base, turns: [turn("a", null, "2026-11-07T10:00:00Z")] })).toBe(false);
    expect(shouldOpenWithTutor({ ...base, agentAvailable: false })).toBe(false);
    expect(shouldOpenWithTutor({ ...base, lead: "lead_every_section" })).toBe(false);
    expect(shouldOpenWithTutor({ ...base, lead: "only_when_asked" })).toBe(false);
  });
});
