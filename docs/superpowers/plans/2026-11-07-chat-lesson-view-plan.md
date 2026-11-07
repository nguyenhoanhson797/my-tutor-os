# Chat Lesson View Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A lesson can be taught in the chat: blocks appear as messages, quizzes and cards are answered in the thread, each lesson has one persistent tutor thread, and the learner's lead level and remembered view are honored.

**Architecture:** The thread is derived on the client from the release blocks, the learner's progress and stored tutor turns. The server stores only tutor turns (agent tasks filed under a server-derived `lesson` conversation) and two learner settings (`lesson_view`, `tutor_lead`) in the learner profile preferences. Chips step through content with no model call.

**Tech Stack:** FastAPI, SQLAlchemy, PostgreSQL, pytest (backend); Next.js, React, vitest, Playwright (web).

**Spec:** `docs/superpowers/specs/2026-11-07-chat-lesson-view-design.md`. Parent: `docs/superpowers/specs/2026-11-06-agent-first-learning-design.md` (6.3, 6.4, 7.6 item 3). Previous slice plan: `docs/superpowers/plans/2026-11-06-onboarding-memory-plan.md`.

## Global Constraints

- Lead levels, exactly: `lead_every_section`, `kick_off_each_lesson`, `only_when_asked`. Default when none is saved: `kick_off_each_lesson`. Default view: `lesson`; views: `lesson`, `tutor`.
- Thread conversation kind is `lesson` (the column is 20 characters). Its id is a name-based UUID (`uuid5`) of tenant, learner, enrollment and lesson, derived on the server only.
- Thread read returns the newest 200 answered turns, oldest first. Model history is the newest 20 `learner_chat` turns of the thread. Every lesson tutor turn is an agent task and counts against the 20 tasks per learner per day; chips, openers and view switches make no model call.
- Answer-key safety: the server never reads `Attempt.feedback` for a chat context, and no answer, explanation, per-option reason or response feedback enters a chat context, tool output, prompt or memory evidence.
- The `block_ids` narrowing of the lesson context stays as it is today, except for the adapt turn.
- Web rules (`application/web/AGENTS.md`): one import surface `@/shared/ui`, tokens only (no raw hex, no `dark:`), all copy through `t()` in `locales/{en,zh,de,fr,pl,uk,vi}/app.json` with `npm run i18n:check` green, accessible names, shells own scrolling, real data only, no dead or disabled controls when the model is offline.
- The working tree is shared with another workstream. Do not touch `web/features/studio/builder/`, `StudioShell.tsx`, `shared/blocks/` or their locale edits. No commits unless the owner asks. Restore `web/tsconfig.json` and `web/next-env.d.ts` if a dev server rewrote them.
- Backend tests need PostgreSQL. The shared test database has very slow disk syncs, so run them against a throwaway in-memory PostgreSQL: `.superpowers/sdd/2026-11-06-onboarding-memory-plan/run_pg_tests.ps1 -Log <file> -UrlFile <file> -Targets <paths> -WithServices` (start the container per that script's header comment). Run `ruff format` and `ruff check` on changed Python.

## Review Focus

1. A lesson with no headings (one section) or no blocks: the opener and closing still render, "Next" is absent, nothing crashes. (Task 5, Task 8)
2. Reload mid-lesson when the resume block is a quiz, was removed from the release, or is missing: the cursor falls back to the last completed block, else to the start. (Task 5)
3. A double tap on "Next", or a send while a turn is in flight: one reveal per tap and no duplicate tutor turn; chips are absent while busy. (Task 5, Task 8)
4. The model goes offline mid-lesson, or a turn fails: the composer is replaced, model chips vanish, stored turns stay visible, and the failed turn offers "Try again" and is not stored. (Task 8)
5. Personalization off, and another learner's ids: no facts or note in the context, nothing staged by `memory.remember`, settings still work; the thread read for an enrollment the learner does not own is `not_found`. (Task 2, Task 3)

---

### Task 1: Lesson settings (backend)

**Files:**
- Create: `application/deeptutor/platform/memory/lesson_settings.py`
- Modify: `application/deeptutor/platform/planner/schemas.py`, `application/deeptutor/platform/planner/router.py`
- Test: `application/tests/platform/planner/test_lesson_settings.py`

**Interfaces:**
- Produces: `GET /api/v1/lesson-settings` and `PUT /api/v1/lesson-settings`, both returning `{"view": "lesson" | "tutor", "lead": <lead level>}`. `PUT` body is `{"view"?: ..., "lead"?: ...}` with at least one key, unknown keys refused.
- Produces: `settings_view(session, actor) -> dict` and `save_settings(session, actor, *, view: str | None = None, lead: str | None = None) -> dict` in `memory/lesson_settings.py`, plus `VIEWS = ("lesson", "tutor")`, `VIEW_KEY = "lesson_view"`, `DEFAULT_LEAD = "kick_off_each_lesson"`.
- Consumes: `TUTOR_LEAD_LEVELS`, `LEAD_KEY` from `memory/onboarding.py`; `planner.service.profile`; `memory.service.preferences` (takes the per-learner advisory lock).

- [x] **Step 1: Write the failing tests** in `test_lesson_settings.py`, using the `planner_db` fixture for the service and `_route_app`/`_login` from `tests/platform/agent/test_limits.py` for HTTP:
  - `test_defaults_are_the_lesson_page_and_kick_off` (new learner: `{"view": "lesson", "lead": "kick_off_each_lesson"}`).
  - `test_saved_lead_from_onboarding_is_the_default_lead`.
  - `test_put_saves_view_and_lead_independently_and_both_survive` (PUT view, then PUT lead, GET shows both).
  - `test_settings_keep_other_profile_preferences_and_survive_a_later_onboarding_write` (`time_zone` and `lesson_view` still present after `PUT /onboarding`).
  - `test_unknown_view_or_lead_or_empty_body_is_422`.
  - `test_settings_work_with_personalization_off`.
  - `test_each_learner_has_their_own_settings`.
- [x] **Step 2: Run them to verify they fail** (routes and module missing).
- [x] **Step 3: Implement** `settings_view` (read-only: no row created, reads `LearningProfile.preferences` directly like `onboarding_view`) and `save_settings` (call `preferences(session, actor)` first for the lock, then read `profile(session, actor)`, merge `VIEW_KEY` and `LEAD_KEY` into `preferences`, write back with the read revision, as `finish_onboarding` does). Add `LessonSettingsInput(Strict)` with `view: Literal["lesson","tutor"] | None` and `lead: Literal[...] | None` and a validator requiring one. Register the two routes beside `/onboarding`.
- [x] **Step 4: Run the tests; expect PASS.** Also run `tests/platform/planner/test_onboarding.py`.
- [x] **Step 5: Checkpoint:** `ruff format`, `ruff check`; no commit.

### Task 2: Lesson thread binding and read (backend)

**Files:**
- Modify: `application/deeptutor/platform/agent/conversations.py`, `application/deeptutor/platform/agent/tasks.py` (`start_task`), `application/deeptutor/platform/agent/router.py`
- Modify (fixtures): `application/tests/platform/agent/test_home_conversations.py`
- Test: `application/tests/platform/agent/test_lesson_thread.py`

**Interfaces:**
- Produces in `conversations.py`: `LESSON_KIND = "lesson"`, `LESSON_THREAD_TURNS = 200`, `lesson_conversation_id(actor, enrollment_id, lesson_id) -> UUID`, `bind_lesson_thread(actor, inputs: dict) -> dict` (a copy of `inputs`), `lesson_thread(session, actor, enrollment_id, lesson_id) -> dict`.
- Produces: `GET /api/v1/agent/lesson-threads/{enrollment_id}/{lesson_id}` returning `{"conversation_id": str, "turns": [{"task_id", "anchor_block_id": str | None, "message", "reply", "remembered": [{"category","text"}], "turn": "chat" | "adapt" | "start", "created_at"}]}`.
- Consumes: `learning.service._enrollment` and `_lesson` for the ownership check (the same pair `authorize_learning` uses).

- [x] **Step 1: Write the failing tests** in `test_lesson_thread.py` (`planner_db` has `session, actor, outsider, enrollment, lesson`; copy `_setup`/`_Gateway` from `test_home_conversations.py`):
  - `test_derived_id_is_stable_and_differs_by_learner_enrollment_and_lesson`.
  - `test_learner_chat_with_enrollment_and_lesson_joins_the_derived_thread_under_kind_lesson` (the row's `conversation_id` and `AgentConversation.kind == "lesson"`).
  - `test_a_client_conversation_id_that_is_not_the_derived_one_is_refused` (validation_error, including the id of an existing home conversation, and including a learner_chat with no lesson_id).
  - `test_replaying_the_same_idempotency_key_returns_the_same_task` (the derived id is bound before the digest).
  - `test_lesson_turns_are_not_listed_as_home_conversations`.
  - `test_thread_read_is_oldest_first_with_anchor_reply_turn_and_remembered` (anchor from stored `block_ids[0]`, `turn` from stored `inputs.turn`, default `chat`).
  - `test_thread_read_skips_unanswered_turns_and_returns_the_newest_200` (insert 205 answered rows directly, expect the newest 200 oldest-first).
  - `test_thread_read_for_an_enrollment_or_lesson_the_learner_does_not_own_is_not_found`.
- [x] **Step 2: Run them; expect FAIL.**
- [x] **Step 3: Implement.** `lesson_conversation_id` is `uuid5` over a fixed project namespace and the string `lesson-thread:{tenant}:{user}:{enrollment}:{lesson}`. `bind_lesson_thread`: with both `enrollment_id` and `lesson_id`, set `conversation_id` to the derived id and raise `PlatformError("validation_error", "This conversation belongs to another surface")` when the client sent a different one; with either missing and a client `conversation_id`, raise the same error; otherwise return the inputs unchanged. A `null` `conversation_id` counts as absent, because the router dumps every `TaskInputs` field. In `start_task`, call it first for `learner_chat` (before `payload` is built) and pass `kind=LESSON_KIND` to `ensure_conversation` for `learner_chat`. `lesson_thread` queries answered `learner_chat` tasks by the `_turns_filter`, newest 200, reversed.
- [x] **Step 4: Update fixtures.** `test_home_conversations.py` starts `learner_chat` tasks inside home conversations. Change its `_turn` helper (and any caller that asserts home behavior) to start `home_chat`, then run the whole file and fix only what the change itself breaks.
- [x] **Step 5: Run `tests/platform/agent/test_lesson_thread.py`, `test_home_conversations.py`, `test_learner_chat.py`, `test_limits.py`; expect PASS.**

### Task 3: Lesson chat context, adapt turn and `memory.remember` (backend)

**Files:**
- Modify: `application/deeptutor/platform/agent/adapters.py` (`_learner_context`, new `_fit_lesson_context`), `agent/policy.py` (`TaskInputs`, `validate_output`), `agent/loop.py` (allowlist, system prompt), `agent/tasks.py` (recorder), `memory/notes.py`
- Modify (existing assertions): `tests/platform/agent/test_home_memory.py` (the two tests naming `learner_chat`), `test_task_types.py` (`EXPECTED_ALLOWLISTS`), `test_builder_tools.py` (the `learner_chat` allowlist row)
- Test: `application/tests/platform/agent/test_lesson_chat_context.py`

**Interfaces:**
- Produces: `TaskInputs.turn: Literal["adapt", "start"] | None = None` (a turn the flow starts itself: "adapt" after a missed question, "start" to open a lesson). Neither is narrowed to its block, and neither lets the memory recorder see the canned message.
- Produces: `notes.note_text(session, actor, enrollment_id) -> str | None` (read-only; `None` when personalization is off or there is no note).
- Produces: the `learner_chat` context keys `history` (list of `{"role","content"}`, at most 20, each cut to 1000 characters), `memory` (from `prompt_facts`), `personalization` (bool), `note` (`str | None`), `settings` (`{"lead": <level>}`), and for `turn == "adapt"` also `focus` (`{"block_id": str, "response": dict, "passed": bool}`).
- Consumes: Task 2's derived thread id (history is read with `conversation_messages(..., task_types=frozenset({"learner_chat"}))` on `lesson_conversation_id(...)`).

- [x] **Step 1: Write the failing tests** in `test_lesson_chat_context.py` (`planner_db`; `AgentContextAdapter().build(session, actor, "learner_chat", {...})`):
  - `test_history_is_the_newest_20_learner_chat_turns_of_this_lesson_thread` (home turns and other lessons' turns are absent).
  - `test_memory_and_note_are_in_the_context_when_personalization_is_on_and_absent_when_off`.
  - `test_lead_comes_from_the_profile_and_defaults_to_kick_off`.
  - `test_adapt_context_carries_response_and_passed_and_the_whole_lesson` (seed an `Attempt` whose `feedback` holds a sentinel explanation; the sentinel and `explanation` must not appear in `json.dumps(context)`).
  - `test_adapt_without_an_attempt_is_a_validation_error` and `test_adapt_needs_exactly_one_block_id`.
  - `test_context_fits_11000_characters_trimming_history_then_memory_then_note_never_the_lesson_or_message`.
  - `test_learner_chat_turn_stages_and_stores_a_remembered_fact` (copy `_run_home_turn` from `test_home_memory.py` with `task_type="learner_chat"` and a context carrying `personalization`), `test_remember_stores_nothing_when_personalization_is_off`.
  - Update the three existing assertions so `learner_chat` now holds `{"outline.read", "lesson.read", "memory.remember"}` and `validate_output("learner_chat", {... "remembered": ...})` passes.
- [x] **Step 2: Run them; expect FAIL.**
- [x] **Step 3: Implement.** Extend `_learner_context` with the keys above; skip `block_ids` narrowing when `inputs.turn` is set and build `focus` from the newest `Attempt` for (enrollment, lesson, block), reading only `response` and `passed`. `_fit_lesson_context` mirrors `_fit_home_context` (cap `HOME_CONTEXT_MAX_CHARS`). Add `memory.remember` to the `learner_chat` allowlist, create `MemoryRecorder` for `{"home_chat", "learner_chat"}` in `tasks.py`, allow `remembered` for both in `validate_output`. Give `learner_chat` a system-prompt suffix (one `_SYSTEM_PROMPT` plus a per-task-type line): teach this one lesson from the supplied data, use `memory.remember` only for what the learner states about themselves in their own message, never state a quiz answer.
- [x] **Step 4: Run `tests/platform/agent` fully; expect PASS** (fix only breakage caused by this task).

### Task 4: Backend seam test

**Files:**
- Test: `application/tests/platform/agent/test_lesson_thread_seam.py`

**Interfaces:** Consumes Tasks 1 to 3 over HTTP, as `test_onboarding_memory_seam.py` does (`_route_app`, `_login`, `_headers`, `_CountingLimiter`).

- [x] **Step 1: Write the failing test** `test_a_lesson_thread_carries_the_learner_and_never_a_key`: onboarding sets `tutor_lead`, `GET /lesson-settings` returns it; start two `learner_chat` turns over `POST /agent/tasks` (enrollment and lesson from the fixture), write replies on the rows, `GET /agent/lesson-threads/...` returns both in order with anchors; the second turn's built context has the first turn as history and the lead; after an attempt whose feedback holds a sentinel, no context and no thread payload contains it.
- [x] **Step 2: Write** `test_lesson_turns_count_against_the_daily_cap_and_settings_calls_do_not`: 20 turns start, the 21st is `429 rate_limited`; `PUT /lesson-settings` and the thread read do not change the count.
- [x] **Step 3: Run; fix what they reveal** (they may expose an ordering bug in Task 2's digest binding).
- [x] **Step 4: Run `tests/platform/operations/test_deletion_inventory.py`** (no new table, expect PASS) and add one assertion to the seam test, using the helper the existing agent deletion test uses, that account deletion removes lesson turns and the settings.
- [x] **Step 5: Backend gate** for `tests/platform` (long run, foreground, throwaway database). Expected: all pass except environment skips.

### Task 5: Thread model (pure functions)

**Files:**
- Create: `application/web/features/tutor/thread.ts`
- Test: `application/web/tests/tutor/thread.spec.ts`

**Interfaces (produces):**
```ts
import type { TutorLead } from "@/features/learner-home/memory/types";
export type LeadLevel = TutorLead; // "lead_every_section" | "kick_off_each_lesson" | "only_when_asked"
export interface StoredTurn { taskId: string; anchorBlockId: string | null; message: string;
  reply: string; remembered: { category: string; text: string }[]; turn: "chat" | "adapt" | "start"; createdAt: string }
export type ThreadItem =
  | { kind: "opener"; key: "opener"; title: string; sections: number; questions: number; resumed: boolean }
  | { kind: "label"; key: string; blockId: string; text: string }
  | { kind: "block"; key: string; block: LearnerBlock; card: boolean }
  | { kind: "turn"; key: string; turn: StoredTurn }
  | { kind: "closing"; key: "closing" };
export type ThreadChip = "start" | "next" | "explain_differently" | "show_example" | "try_again";
export function initialCursor(blocks: LearnerBlock[], completedIds: string[], resumeBlockId: string | null | undefined): number;
export function nextCursor(blocks: LearnerBlock[], cursor: number): number;
export function buildThread(input: { title: string; blocks: LearnerBlock[]; cursor: number; turns: StoredTurn[] }): ThreadItem[];
export function chipsFor(input: { lead: LeadLevel; agentAvailable: boolean; blocks: LearnerBlock[]; cursor: number; busy: boolean; failed: boolean }): ThreadChip[];
export function shouldAdapt(input: { lead: LeadLevel; agentAvailable: boolean; passed: boolean; blockId: string; turns: StoredTurn[] }): boolean;
export function shouldOpenWithTutor(input: { lead: LeadLevel; agentAvailable: boolean; turns: StoredTurn[] }): boolean;
```
`cursor` is the index of the last revealed block, `-1` when none. Card blocks are `quiz.*`, `flashcards`, `reflection`. `LearnerBlock` is from `@/features/platform/contracts`.

- [x] **Step 1: Write the failing tests** (all pure; blocks built inline like `tests/tutor/transcript.spec.tsx`):
  - `initialCursor`: resume block wins; falls back to the last completed index; a resume id not in the lesson falls back to the last completed index, then to `-1`; empty lesson gives `-1`.
  - `nextCursor`: one step reveals the next non-heading block and every heading directly before it; stops at the last index; never returns more than `blocks.length - 1`.
  - `buildThread`: opener first with `sections` (headings, minimum 1 when there are blocks) and `questions` (`quiz.*` count); headings become `label` items; quiz, flashcards and reflection become `block` items with `card: true`; blocks after the cursor are absent; `closing` only when the last block is revealed; a turn is placed right after its anchor block when revealed, else at the end; same-anchor turns keep time order; zero blocks gives opener and closing only; `resumed` is an input the view fixes on arrival (the initial cursor is at least 0), so stepping forward from Start does not turn the opener into a resume line.
  - `chipsFor`: `["start"]` at `-1`; `["next"]` plus both model chips online at `lead_every_section` and `kick_off_each_lesson`; `["next"]` only at `only_when_asked`; model chips never when offline; no `next` at the last block; `try_again` first when `failed`; `[]` when `busy`.
  - `shouldAdapt`: true only for `lead_every_section`, online, not passed, and no stored `adapt` turn anchored on that block.
  - `shouldOpenWithTutor`: true only for `kick_off_each_lesson`, online, and no stored turns.
- [x] **Step 2: Run `npx vitest run tests/tutor/thread.spec.ts`; expect FAIL.**
- [x] **Step 3: Implement** with no React or fetch imports.
- [x] **Step 4: Run; expect PASS.** Run `npx eslint features/tutor/thread.ts tests/tutor/thread.spec.ts`.

### Task 6: Session, chat hook and data hooks (web)

**Files:**
- Modify: `application/web/features/player/useLessonSession.tsx`, `application/web/features/learner-home/useLearnerChat.ts`, `application/web/features/learner-home/types.ts`
- Create: `application/web/features/tutor/useLessonThread.ts`, `application/web/features/tutor/useLessonSettings.ts`
- Test: `application/web/tests/tutor/hooks.spec.tsx`, plus the existing `tests/learner-home/use-learner-chat.spec.tsx`

**Interfaces:**
- Produces on the session: `advanceTo(blockId: string): Promise<void>` (records every non-quiz block up to and including `blockId` as completed and sets `resume_block_id` to `blockId`, through the existing progress call), and the reader's `progress.resume_block_id` now follows the last `updateProgress`.
- Produces: `useLearnerChat` context gains `onSettled?: (result: { ok: boolean }) => void`; `send(draft, options?: { blockId?: string | null; turn?: "adapt" | "start" })`, where `options.blockId` overrides the context block and `turn` is sent as `inputs.turn`.
- Produces: `useLessonThread(enrollmentId, lessonId): { status: "loading" | "ready" | "error"; turns: StoredTurn[]; refresh(): Promise<void> }` reading `GET /agent/lesson-threads/...` and mapping snake_case to `StoredTurn`.
- Produces: `useLessonSettings(): { status: "loading" | "ready" | "error"; view: "lesson" | "tutor"; lead: LeadLevel; save(patch: { view?: "lesson" | "tutor"; lead?: LeadLevel }): Promise<void> }`. A missing or malformed payload reads as the defaults (`lesson`, `kick_off_each_lesson`); `save` updates local state first and rolls back on failure.

- [x] **Step 1: Write the failing tests** in `hooks.spec.tsx` (mock `platformFetch` as `transcript.spec.tsx` does): `advanceTo` sends one `PUT /enrollments/e1/progress` with the non-quiz ids through the block and `resume_block_id`, and a remount reads the new resume block; `send` with `{ blockId, turn: "adapt" }` posts `inputs.block_ids = [blockId]` and `inputs.turn = "adapt"`; `onSettled` fires once on success and once on failure; `useLessonThread` maps a response and `refresh` re-reads; `useLessonSettings` defaults on `{}`, saves with `PUT /lesson-settings`, and rolls back on a 500.
- [x] **Step 2: Run; expect FAIL.**
- [x] **Step 3: Implement.** Keep the existing lesson page behavior unchanged.
- [x] **Step 4: Run `npx vitest run tests/tutor tests/learner-home/use-learner-chat.spec.tsx tests/player`; expect PASS.**

### Task 7: Which view opens (web)

**Files:**
- Modify: `application/web/features/tutor/LessonExperience.tsx`, `application/web/app/(product)/learn/courses/[enrollmentId]/lessons/[lessonId]/page.tsx`
- Test: `application/web/tests/tutor/experience.spec.tsx`; update `tests/tutor/transcript.spec.tsx` mode tests

**Interfaces:** `LessonExperience` props become `{ enrollmentId; lessonId; initialMode?: "lesson" | "tutor" }`; `page.tsx` passes `"lesson"` or `"tutor"` only when `?mode=` says so, else `undefined`.

- [x] **Step 1: Write the failing tests:** no `?mode=` and saved `view: "tutor"` opens the tutor; no saved choice opens the lesson page; `?mode=lesson` beats a saved `tutor` and does not write the setting; the in-page switch writes `PUT /lesson-settings` with `{view}`; while settings load the loading status shows and no view flashes; a settings failure opens the lesson page.
- [x] **Step 2: Run; expect FAIL.**
- [x] **Step 3: Implement.** Use `useLessonSettings`. Replace the page comment (the 2026-11-04 direction is superseded by the owner's 2026-11-07 choice: the lesson page is the default, the last choice is remembered). Grep `web/` for other links to `mode=` and confirm none need a change.
- [x] **Step 4: Run `npx vitest run tests/tutor`; expect PASS.**

### Task 8: The thread view (web)

**Files:**
- Create: `application/web/features/tutor/LessonThread.tsx`, `ThreadChips.tsx`, `LeadSwitch.tsx`
- Modify: `application/web/features/tutor/TutorTranscript.tsx` (becomes the shell), `tutor.module.css`, `application/web/locales/{en,zh,de,fr,pl,uk,vi}/app.json`
- Test: `application/web/tests/tutor/transcript.spec.tsx` (rewritten), `application/web/tests/tutor/thread-view.spec.tsx`

**Interfaces:** Consumes `buildThread`, `chipsFor`, `shouldAdapt`, `shouldOpenWithTutor` (Task 5), the hooks and `advanceTo` (Task 6). `LeadSwitch` uses `leadLabel` from `@/features/learner-home/onboarding/steps` (no new lead strings) and the `LeadLevel` type from Task 5. Cards render through the existing `BlockView` with the same `answer`, `submitAttempt`, `rate` and `saveReflection` session calls the lesson page uses.

- [x] **Step 1: Write the failing tests** (mock `platformFetch`; `agent/status` available or not):
  - Opens at the opener with a "Start" chip and a counts line; "Start" reveals the first block and the headings before it; "Next" reveals one step and issues one progress write; a second tap while busy does nothing.
  - A quiz card is answered and checked in the thread with `POST /enrollments/e1/attempts`, and the lesson page shows the same answer.
  - `lead_every_section`, online: a failed attempt starts exactly one `POST /agent/tasks` with `inputs.turn === "adapt"` and `block_ids` of the quiz; a passed attempt, a second failure on the same block, and the other two levels start none.
  - `kick_off_each_lesson`: "Start" sends one opener turn when there are no stored turns and none when there are; `only_when_asked` starts no task on its own.
  - Offline (`available: false`): no textbox, no "Explain differently" or "Show an example", "Next" works, the "Reading and practice still work without the AI Companion." line shows.
  - Stored turns appear right after their anchor block; a stored turn with `remembered` shows a "Remembered: {{text}}" line; a failed send shows an alert and a "Try again" chip and nothing is stored.
  - `LeadSwitch` changes the level, saves `PUT /lesson-settings` with `{lead}`, and the new level applies to the next step.
  - A lesson with no headings and a lesson with no blocks render without error and show the closing message with "Resume lesson" or "Back to course".
  - The "Lesson view" chip switches with the last revealed block in the URL hash (`#block-<id>`), so the lesson page lands on the same block.
  - Thread region has `role="log"`, chips are buttons with accessible names, and focus returns to the chips row after a reveal.
- [x] **Step 2: Run; expect FAIL.**
- [x] **Step 3: Implement.** Retire the Plan card, the single practice card and the Navigate card (the closing message keeps Navigate's "Next lesson / Resume lesson / Back to course" content from the same data). Keep the rail and header. New English strings (add all seven locales, English text is the key): `Start`, `Next`, `Explain differently`, `Show an example`, `Try again`, `Today: {{lesson}}`, `Sections: {{sections}} · Questions: {{questions}}`, `Welcome back. Pick up where you left off.`, `You have reached the end of this lesson.`, `Remembered: {{text}}`, `Tutor style`, and the four fixed messages the chips send to the tutor (`Please explain this a different way.`, `Please show me an example of this.`, `Please introduce this lesson.`, `I got that question wrong. Help me understand it.`). Reuse existing keys wherever one exists (`Lesson view`, `Tutor`, `Resume lesson`, `Back to course`, `Jump to the newest message`, the offline line). After a settled turn call `useLessonThread.refresh()`, then `chat.reset()` when the read succeeded and the chat is not busy.
- [x] **Step 4: Run `npx vitest run tests/tutor tests/player tests/learner-home`; expect PASS.** Run `npm run i18n:check`.

### Task 9: Gates, real flow check and docs

**Files:**
- Create: `.ui-audit-redesign/lesson-thread-capture.mjs` and captures in `.ui-audit-redesign/check/lesson-thread-*.png`
- Modify: `docs/superpowers/specs/2026-11-06-agent-first-learning-design.md` (6.3: add one line that the owner confirmed on 2026-11-07 the lesson page is the default, the choice is remembered, and the thread is derived), this plan (tick steps)

- [x] **Step 1: Web gate**, one run in the foreground: `npm run check:fast` from `web/`. The known studio canvas benchmark failure belongs to another workstream and passes in isolation (`npx vitest run tests/studio/canvas.spec.tsx --maxWorkers=1`). Then `npx eslint features/tutor "app/(product)/learn" tests/tutor` shows no warnings.
- [x] **Step 2: Migrate check.** No migration is expected. Confirm with `alembic` heads that nothing changed, and that `tests/platform/test_migrations_*.py` still pass.
- [x] **Step 3: Real flow check.** Start a test API on port 8210 against the dev database (not the owner's port 8200) and a dev web server on port 3210 with `--webpack` and `DEEPTUTOR_NEXT_DIST_DIR=.next-lesson-check`. Reuse the learner, course and enrollment helpers from the existing capture scripts in `.ui-audit-redesign/`. With no model configured, check at 1440, 1024, 390 and 320: default opens the lesson page; switching to the tutor remembers across a reload; Start and Next step through blocks; a quiz card is answered and the lesson page shows it; the offline replacement shows; no horizontal overflow; tab order. Model-on paths are covered by the scripted tests (live model runs need external credentials). Stop both servers and restore `web/tsconfig.json` and `web/next-env.d.ts`.
- [x] **Step 4: Teardown.** Remove the throwaway database container and scratch logs. Tick this plan's checkboxes and add a short gate results block under this task, as the previous plan does. Report the changed-file list and gate output. No commit unless the owner asks.

#### Gate results (2026-11-07)

- **Backend, full `tests/platform` on a throwaway Postgres:** 844 passed, 6 skipped, 2 failed. Both failures come from the gate environment, not this slice: `test_events.py::test_0013…` refuses a database whose name lacks "test", and `test_paths.py::test_account_deletion…` needs S3 storage and `PLATFORM_AGENT_STATE_ROOT`, which a gate without the dev stores does not set (`account/delete` answers 503 "Account lifecycle storage unavailable"). The seam test covers account deletion with its own adapters and passes. After the `start` turn was added, `tests/platform/agent`, `planner` and `operations` ran again: 448 passed, 3 skipped, 2 failed (the same `test_0013…`, plus `planner/test_migration.py::test_0005…`, which fails only when run in that subset, an import-order effect, and passes alone).
- **Web:** `tokens`, `contracts`, `architecture`, `typecheck` and `test:node` passed. `vitest run`: 774 passed, 1 failed (`studio/canvas.spec.tsx` 150-block budget, another workstream's load-sensitive benchmark; 9/9 in isolation). `npm run lint`: 0 errors. `npm run i18n:check`: parity OK, 100% of used keys in all seven locales. `eslint features/tutor "app/(product)/learn" tests/tutor features/player features/learner-home`: clean.
- **Migrations:** `alembic heads` is the single head `0023_memory_notes`; this slice adds none.
- **Real flow check** (`.ui-audit-redesign/lesson-thread-capture.mjs`, throwaway database with all migrations, API on 8210, dev web on 3210, no model configured): 120 of 120 checks passed at 1440, 1024, 390 and 320 (the 1440, 1024 and 390 run: 90/90 after its one sign-in failure at 320, which was the 10-per-15-minute login limit; the 320 run repeated alone: 30/30). Evidence: `.ui-audit-redesign/check/lesson-thread-*.png` and `lesson-thread-report-*.json`. It used a throwaway database instead of the dev one, so the owner's data was never touched.
- **Two defects found by running it, fixed before the gate:** the opener flipped to the resume line after Start (now fixed on arrival), and the opener turn sent `turn: "start"`, which the server refused with a 422 (the server now accepts `"start"`, taught against the whole lesson like an adapt turn).
- Teardown: servers stopped, `lesson_e2e` and the Postgres container removed, `web/next-env.d.ts` restored, `web/tsconfig.json` unchanged, scratch logs and credentials removed. Nothing committed.
- Package rename: after the backend gate ran, another workstream renamed the Python package from `deeptutor` to `mytutoros` in the shared tree. The files this plan names under `deeptutor/platform/` now live under `mytutoros/platform/`, with the changes intact. The five backend test files collect (66 tests) and the modules import under the new name. The database-backed tests were not rerun after the rename, because the throwaway database is already removed.
