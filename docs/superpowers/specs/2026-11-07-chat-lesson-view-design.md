# Chat lesson view (Slice 3 of agent-first learning)

Date: 2026-11-07. Status: approved by the owner on 2026-11-07. Scope: `application/web` and
`application/deeptutor/platform`. Parent design:
`2026-11-06-agent-first-learning-design.md` (sections 6.3, 6.4, 7.6 item 3, 8 item 3).

Decisions marked **(owner)** were made by the owner in the brainstorm. Decisions marked
**(proposed)** are the designer's calls, open to correction.

## 1. Intent

A learner can take a lesson in the chat, taught like a live tutor, over the same
content, answers and progress as the lesson page. The lesson's blocks appear as
messages. Quizzes, flashcards and reflections are cards answered in the thread. Each
lesson has one thread that survives a reload. How much the tutor speaks is the learner's
choice (the lead level).

Why: Slice 2 gave the agent a memory of the learner and a saved lead level, but no
lesson uses either. Today's tutor view is a stack of cards (Plan, Navigate, all content
in one body, one practice card) followed by chat bubbles that live only in component
state and vanish on reload. It is not a conversation, it ignores the lead level, and
its composer is disabled when the model is offline.

## 2. Goals

1. The chat view shows a lesson's blocks as messages, in lesson order, revealed one step
   at a time. Interactive blocks are cards in the thread.
2. Answers, attempts, progress and mastery are the ones the lesson page uses. Answering
   in either view answers in both.
3. Each lesson has one persistent thread of tutor turns per learner **(owner)**.
4. The lead level (every section, kick off, only when asked) decides when the tutor
   speaks **(owner)**. It is set in onboarding and switchable in the thread header.
5. The lesson page is the default view. The learner's last explicit choice is remembered
   across devices **(owner: default; owner confirmed remembering, 2026-11-07)**.
6. Offline, every level falls back to step-by-step chips with no model call, and no
   disabled message box is shown.
7. The lesson chat knows the learner: it receives the same memory context as the home
   chat (L3 facts and the enrollment's L2 note when personalization is on) and has
   `memory.remember`.

## 3. Non-goals

- A stored copy of block messages (rejected approach B). Blocks are drawn from content.
- Model-written graded questions. Check questions come from the lesson's own quiz blocks.
- Changes to grading, attempts, mastery, the release or the lesson page layout.
- Retrieval, concept tools, the plan card, building or tailoring (Slices 4 to 7).
- Making the home agent read lesson threads (`lesson_thread.read` arrives with the plan
  card, Slice 6).

## 4. Anti-goals (a failure even if it technically works)

- An answer key, explanation, per-option reason or response feedback reaches a lesson
  chat context, tool output, prompt or memory evidence.
- Chat view progress that differs from the lesson page for the same lesson.
- A model call made only to step through content (chips, openers, resume).
- A disabled composer or dead chip shown when the model is offline.
- The thread claims a fact was remembered when no `MemoryFact` row exists.
- A remembered view or lead level that leaks between learners, or is lost when
  personalization is off (both are planner settings, like pace).
- The thread losing or reordering tutor turns after a reload.
- A lesson turn filed in a home thread, or any thread that is not the lesson's own.

## 5. Constraints

- **Web rules** (`application/web/AGENTS.md`): one import surface, tokens only, all copy
  through `t()` in seven locales, real data only, accessible names, shells own
  scrolling. Presentational rule 9 (no change to fetch, enrollment or autosave behavior)
  applies to the lesson page; the chat view may add its own calls.
- **Current code to build on:**
  - `features/tutor/LessonExperience.tsx` switches `lesson` and `tutor` over one
    `LessonSessionProvider` and keeps `?mode=` in step with `replaceState`.
  - `features/tutor/TutorTranscript.tsx` is the card layout to replace.
  - `features/learner-home/useLearnerChat.ts` already accepts `conversationId`,
    `initialMessages`, `blockId` and a task type.
  - `app/(product)/learn/courses/[enrollmentId]/lessons/[lessonId]/page.tsx` opens the
    tutor unless `?mode=lesson`. This reverses owner direction 2026-11-04 and gets a
    note.
- **The lesson chat task** is `learner_chat` (`agent/loop.py`, `agent/adapters.py`).
  Its context is the course, the lesson (already stripped of keys), progress and the
  message. It has no history, no memory and no `memory.remember`. Tools: `outline.read`,
  `lesson.read`. The lesson page does not send a `conversation_id` today. `start_task`
  accepts one from the client for any task type and files it with no kind
  (`agent/tasks.py:379-388`), so a lesson turn could today land in any conversation the
  learner owns, including a home thread.
- **Conversations.** `ensure_conversation(kind)` and `conversation_messages(task_types,
  limit)` exist (the limit defaults to 20). Only `home_chat` sets a kind today
  (`agent/tasks.py:387`). Stored task inputs keep `block_ids`.
- **Progress** is keyed by enrollment, release and block; `LessonProgress` has
  `resume_block_id` (`learning/models.py`). Progress and attempts are keyed by lesson
  id, and lesson ids are the draft's ids, so they carry across a release upgrade.
- **Lead level** is `tutor_lead` in `LearningProfile.preferences`
  (`memory/onboarding.py`). Its values are `lead_every_section`,
  `kick_off_each_lesson`, `only_when_asked`.
- **Budgets.** All agent tasks count against 20 per learner per day. Onboarding is not an
  agent task (it makes no model call), so it never counted. Every lesson tutor turn is an
  agent task and counts.
- **Workspace.** Shared working tree; no commits unless the owner asks.

## 6. Approaches considered

- **A. Derived thread (chosen by the owner).** Block messages are rendered from the
  release content and the learner's progress. The server stores only tutor turns (as
  agent tasks in one conversation per lesson) and the learner's settings. Chips step
  through content with no model call. Trade-off: the thread is rebuilt on every open, so
  it cannot replay exactly what the learner saw.
- **B. Stored thread.** Every message, blocks included, is written as a row. Exact
  replay, but it duplicates content, drifts from progress, and needs tables and
  migrations.
- **C. Keep the cards.** Add chips, persistence and the lead switch to today's layout.
  Cheapest, but blocks do not appear as messages, so it misses the goal.

## 7. Design

### 7.1 Which view opens (owner, proposed mechanics)

- The lesson page is the default **(owner)**. `?mode=` in the URL wins for that visit.
- The last view the learner picks with the in-page switch is saved as a setting and used
  when the URL carries no `?mode=`. A shared link never overwrites the saved choice.
- `LessonExperience` reads the setting on the client, in parallel with the lesson data,
  and shows the existing loading state until both are ready, so the view never flips.
  If the setting cannot be read, the lesson page opens.
- Settings API (proposed): `GET` and `PUT /lesson-settings`, returning and accepting
  `{view: "lesson" | "tutor", lead: <level>}`. They are stored with the learner profile
  preferences next to `tutor_lead` (new key `lesson_view`), write through the profile's
  revision and lock rules on the server, and work with personalization off. An unset
  value reads as `view: "lesson"` and the saved onboarding lead, else
  `kick_off_each_lesson`.

### 7.2 The thread

The thread is a pure function of three inputs: the lesson's blocks, the learner's
progress, and the stored tutor turns.

- **Messages from blocks (proposed).** One message per block, in lesson order. Headings
  become section labels. Text, quote, callout, code, image, diagram, file and video
  blocks are tutor messages. Quiz, flashcard and reflection blocks are cards rendered
  with the existing `BlockView` and answered through the same session calls as the
  lesson page.
- **Reveal cursor.** Blocks up to the learner's furthest block (the completed blocks and
  `resume_block_id`) are shown, plus the next one. "Next" reveals the next block and
  records it through the same progress call the lesson page uses. No new progress table.
- **Switching views** lands on the same block (hash or resume block), as today.
- **Tutor turns.** Stored turns are placed right after the block they were anchored to
  (the stored `block_ids` of the task), in time order within an anchor. Turns with no
  anchor go at the end in time order.
- **End of lesson.** When the last block is revealed and answered, the tutor shows the
  existing Navigate content as a closing message with "Resume lesson" or "Back to
  course". Today's Plan card becomes the opener message (7.3).
- **Persistent thread.** One conversation per learner and lesson, of a new kind
  `lesson`. Its id is derived on the server (a name-based UUID of the tenant, learner,
  enrollment and the lesson the context resolved), so a reload finds the same thread.
  - Every `learner_chat` task joins the derived thread and files it under kind
    `lesson`. A `conversation_id` sent by the client for `learner_chat` is refused unless
    it equals the derived id, and `ensure_conversation` already refuses an id that
    belongs to another surface.
  - A read call returns the stored turns with their anchors: the newest 200 turns, so a
    reload shows what the learner saw. The model's context uses the newest 20 (7.5).
  - A lesson that a creator removes leaves a stored thread that is no longer shown. It is
    deleted with the account.

### 7.3 Lead levels (owner levels, proposed mechanics)

Who calls the model at each level:

| Level | Opening | Stepping | Model turns |
|---|---|---|---|
| Lead every section | Deterministic opener | "Next" chip | After a failed or exhausted attempt on a quiz card ("adapt"), and on the learner's questions and chips |
| Kick off each lesson | One model turn when the learner first taps "Start" (no stored turns yet), else deterministic | "Next", "Explain differently", "Show an example" | The opener, the learner's questions and chips |
| Only when I ask | None | "Next" | Only the learner's typed questions |

- **Deterministic opener:** the lesson title, the section and question counts, and a
  "Start" chip. Built from the release, never from model text. On a returning visit it
  says where the learner left off.
- **"Explain differently" and "Show an example"** are chips that send a fixed message
  anchored on the current block. They are model turns and appear only when the model is
  available.
- **Adapt turn (proposed).** After a quiz attempt fails, the thread starts one model
  turn. The client names only the block. The server reads the learner's newest stored
  `Attempt` for it and builds the context from the question text and option texts
  (already in the learner view), the stored `response` and the stored `passed` flag. The
  pass or fail flag is allowed because it tells the learner nothing the card did not.
  The server never reads the attempt's `feedback`, and the context carries no key, no
  explanation and no per-option reason. The tutor explains from the lesson text.
- **Opening turn.** At "kick off each lesson", the first "Start" sends one fixed message
  marked `turn: "start"`, anchored on the first block shown. Like an adapt turn it is
  taught against the whole lesson (the anchor only places it in the thread), its stored
  message is not shown, and the memory recorder gets no learner words from it.
- **Check questions** at "lead every section" are the lesson's own quiz cards. A section
  without a quiz moves on with chips; the tutor does not invent a graded question.
  Why: the 20 turns a day budget would otherwise be spent in two or three lessons. If
  the owner wants the model to speak at every section, that needs its own lesson-tutor
  budget (an open decision for the owner, not part of this slice).
- **Switch.** A control in the thread header sets the level (saved through 7.1's API) and
  applies to the next step.

### 7.4 Offline and unavailable states

- When the agent is unavailable (`agentAvailable === false`) the composer is replaced by
  the chips row (Next only) and a line saying reading and practice still work. No
  disabled textbox is rendered.
- Model chips are absent while offline, not disabled. Openers and resume lines are
  deterministic, so every level works offline.
- A turn that fails shows an error line with a "Try again" chip. It is not stored.

### 7.5 Memory in the lesson chat

- `learner_chat` context gains the learner's L3 facts and the enrollment's L2 note, using
  the same builder and the same personalization rule as the home context (7.7 of the
  parent design).
- It also gains the newest 20 turns of its own lesson thread as history (parent design
  7.6 item 3), read with `learner_chat` as the only task type, so the chips and the
  adapt turn can refer to the previous reply. The lead level and pace appear as settings, not facts, so they work
  with personalization off.
- `learner_chat` gains `memory.remember`. The home chat shows nothing for remembered
  facts today, so this slice adds a small "Remembered: ..." line under a tutor reply in
  the lesson thread. It is built from the `remembered` list on the stored turn, which the
  write phase rewrites to the facts that were actually saved, so the line can never name
  a fact that has no row.
- Answer-key safety holds: the existing evidence guards and key stripping apply, and a
  seam test proves it with an attempted quiz in the thread.
- The home consolidation job keeps reading `home_chat` turns only. Reading lesson
  threads for L2 notes is left for Slice 6, when `lesson_thread.read` exists.

### 7.6 Budget

Chips that only step, openers, resume lines and the view switch make no model call.
Tutor turns count as chat tasks against the existing daily limits. No new counter.

### 7.7 Frontend structure (proposed)

Inside `features/tutor/`:

- `thread.ts`: pure builder (blocks, progress, stored turns to messages) and the lead
  rules. Unit tested without React.
- `LessonThread.tsx` (messages and cards), `ThreadChips.tsx`, `LeadSwitch.tsx`.
- `useLessonSettings.ts`, `useLessonThread.ts` (stored turns, anchors, chips).
- `TutorTranscript.tsx` becomes the shell that composes them; its Plan, Navigate and
  single practice card are retired. Its rail and header stay.

New primitives go through `@/shared/ui`. New strings go to all seven locales.

### 7.8 Data and operations

- No new table is expected: the thread is agent tasks plus an `AgentConversation` row
  of a new kind, and the settings are profile preference keys. The builder confirms
  whether a migration is needed (for example, the kind column length is 20).
- Export and deletion already cover agent tasks, conversations and profile
  preferences. A test proves lesson turns and the settings are removed with the
  account.

## 8. Testing (shape, not a list)

- Pure tests for the thread builder: ordering, cursor, anchors, sections without
  headings, and each lead level's rules.
- Component tests: chips per level, offline replacement, switch persistence, cards
  answered in the thread update the same session as the lesson page.
- Backend seam tests: a lesson thread survives a reload with anchors in place; no answer
  key, explanation or feedback in the `learner_chat` context after a failed attempt;
  `memory.remember` stores a fact; the thread and the settings are deleted with the
  account; turns count against the daily cap and chips do not.
- A real browser check at 1440, 1024, 390 and 320, with the model on and off.

## 9. Left to the builder

- Exact section grouping when a lesson has no headings, and chip copy.
- How the "Next" step calls the existing progress endpoints for each block type.
- The final shape of the thread read call and the settings payload.
- Whether the kind column or any index needs a migration.
- The visual treatment of cards in the thread, within the design system.
