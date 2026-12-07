import type { AskUserQuestion } from "@/features/learner-home/chatTypes";
import type { TutorLead } from "@/features/learner-home/memory/types";
import type { ChatActivityItem } from "@/shared/chat/activity";
import type { ChatQuiz, QuizResult } from "@/shared/chat/quiz";
import type { LearnerBlock } from "@/shared/contracts/platform";

/**
 * The lesson chat thread is a pure function of the lesson's blocks, how far the
 * learner has read, and the tutor turns the server stored. Nothing here fetches
 * or renders: the components feed this module and draw what it returns.
 *
 * `cursor` is the index of the last revealed block, `-1` when none is.
 */

export type LeadLevel = TutorLead;

export interface StoredTurn {
  taskId: string;
  anchorBlockId: string | null;
  message: string;
  reply: string;
  remembered: { category: string; text: string }[];
  /** `adapt` follows a missed question and `start` opens a lesson; neither shows a learner message. */
  turn: "chat" | "adapt" | "start";
  createdAt: string;
  /** The turn's activity, when the stored view carried it. Otherwise it is replayed from its task log. */
  activity?: ChatActivityItem[];
  /** The card this turn presented, from the stored thread view; absent when it presented none. */
  quiz?: ChatQuiz;
  /** The grades the turn produced. A card may sit in an earlier turn than the grades for it. */
  quizResults?: QuizResult[];
  /** The question the turn asked, so a reloaded lesson thread draws its card. */
  question?: AskUserQuestion;
  /** The question's card is closed: the learner answered, or a later turn followed it. */
  answered?: boolean;
}

export type ThreadItem =
  | { kind: "opener"; key: "opener"; title: string; sections: number; questions: number; resumed: boolean }
  | { kind: "label"; key: string; blockId: string; text: string }
  | { kind: "block"; key: string; block: LearnerBlock; card: boolean }
  | { kind: "turn"; key: string; turn: StoredTurn }
  | { kind: "closing"; key: "closing" };

export type ThreadChip = "start" | "next" | "explain_differently" | "show_example" | "try_again";

const isHeading = (block: LearnerBlock) => block.type === "heading";
const isQuiz = (block: LearnerBlock) => block.type.startsWith("quiz.");
const isCard = (block: LearnerBlock) =>
  isQuiz(block) || block.type === "flashcards" || block.type === "reflection";

/** Where a returning learner's thread opens: their resume block, else the last block they completed. */
export function initialCursor(
  blocks: LearnerBlock[],
  completedIds: string[],
  resumeBlockId: string | null | undefined,
): number {
  if (blocks.length === 0) return -1;
  if (resumeBlockId) {
    const resumed = blocks.findIndex(block => block.id === resumeBlockId);
    if (resumed >= 0) return resumed;
  }
  const completed = new Set(completedIds);
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    if (completed.has(blocks[index].id)) return index;
  }
  return -1;
}

/** One step: the next block that is not a heading, and every heading directly before it. */
export function nextCursor(blocks: LearnerBlock[], cursor: number): number {
  const last = blocks.length - 1;
  if (last < 0) return -1;
  let index = Math.min(Math.max(cursor, -1), last);
  if (index >= last) return last;
  index += 1;
  while (index < last && isHeading(blocks[index])) index += 1;
  return index;
}

export function buildThread(input: {
  title: string;
  blocks: LearnerBlock[];
  cursor: number;
  turns: StoredTurn[];
  /** Whether the learner arrived part-way through. Fixed at arrival so the opener keeps its wording as they step. */
  resumed: boolean;
}): ThreadItem[] {
  const { title, blocks, turns } = input;
  const last = Math.min(input.cursor, blocks.length - 1);
  const sections = blocks.filter(isHeading).length;
  const items: ThreadItem[] = [
    {
      kind: "opener",
      key: "opener",
      title,
      sections: blocks.length > 0 ? Math.max(1, sections) : 0,
      questions: blocks.filter(isQuiz).length,
      resumed: input.resumed,
    },
  ];

  const revealed = new Set(blocks.slice(0, last + 1).map(block => block.id));
  const byAnchor = new Map<string, StoredTurn[]>();
  const loose: StoredTurn[] = [];
  const inTimeOrder = [...turns].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const turn of inTimeOrder) {
    if (turn.anchorBlockId && revealed.has(turn.anchorBlockId)) {
      byAnchor.set(turn.anchorBlockId, [...(byAnchor.get(turn.anchorBlockId) ?? []), turn]);
    } else {
      loose.push(turn);
    }
  }

  for (let index = 0; index <= last; index += 1) {
    const block = blocks[index];
    items.push(
      isHeading(block)
        ? {
            kind: "label",
            key: `label-${block.id}`,
            blockId: block.id,
            text: (block.data as { text: string }).text,
          }
        : { kind: "block", key: `block-${block.id}`, block, card: isCard(block) },
    );
    for (const turn of byAnchor.get(block.id) ?? []) {
      items.push({ kind: "turn", key: `turn-${turn.taskId}`, turn });
    }
  }
  if (blocks.length === 0 || last >= blocks.length - 1) items.push({ kind: "closing", key: "closing" });
  for (const turn of loose) items.push({ kind: "turn", key: `turn-${turn.taskId}`, turn });
  return items;
}

/** The chips under the thread. Model chips are absent, not disabled, while the tutor is offline. */
export function chipsFor(input: {
  lead: LeadLevel;
  agentAvailable: boolean;
  blocks: LearnerBlock[];
  cursor: number;
  busy: boolean;
  failed: boolean;
}): ThreadChip[] {
  if (input.busy) return [];
  const chips: ThreadChip[] = input.failed ? ["try_again"] : [];
  if (input.blocks.length === 0) return chips;
  if (input.cursor < 0) return [...chips, "start"];
  if (input.cursor < input.blocks.length - 1) chips.push("next");
  if (input.agentAvailable && input.lead !== "only_when_asked") {
    chips.push("explain_differently", "show_example");
  }
  return chips;
}

/** Whether a failed question earns one automatic tutor turn: once per block, only at the every-section level. */
export function shouldAdapt(input: {
  lead: LeadLevel;
  agentAvailable: boolean;
  passed: boolean;
  blockId: string;
  turns: StoredTurn[];
}): boolean {
  return (
    input.lead === "lead_every_section" &&
    input.agentAvailable &&
    !input.passed &&
    !input.turns.some(turn => turn.turn === "adapt" && turn.anchorBlockId === input.blockId)
  );
}

/** Whether tapping Start also asks the tutor for an introduction: once per lesson, at the kick-off level. */
export function shouldOpenWithTutor(input: {
  lead: LeadLevel;
  agentAvailable: boolean;
  turns: StoredTurn[];
}): boolean {
  return input.lead === "kick_off_each_lesson" && input.agentAvailable && input.turns.length === 0;
}
