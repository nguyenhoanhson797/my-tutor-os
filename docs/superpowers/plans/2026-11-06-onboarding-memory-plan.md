# Onboarding and Structured Memory Implementation Plan (Slice 2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new learner is greeted by a short onboarding that stores confirmed facts and a schedule, the agent keeps four kinds of private memory (with "You said" and "Noticed" labels), and a "What your agent knows" page lets the learner see, edit, delete and export all of it.

**Architecture:** Memory stays on the platform PostgreSQL. `MemoryFact` gains a `source` and four categories. Noticed facts and L2 course notes are written only by server code (a daily consolidation job), never by an API write that skips confirmation. The chat agent writes only through a staged `memory.remember` tool whose facts are stored in the job's write phase, after the learner's own words are verified. Onboarding is a guided flow in the web app. It makes no model calls, so it works offline and cannot touch the chat budget. It stores each fact through the existing confirmed `POST /memory`.

**Tech Stack:** FastAPI, SQLAlchemy, Alembic, PostgreSQL JSONB, the platform job dispatcher (`PhasedJobHandler`), Next.js (App Router), React, `@/shared/ui`, i18next, vitest, pytest.

**Spec:** `docs/superpowers/specs/2026-11-06-agent-first-learning-design.md` (sections 6.2, 6.4, 6.9, 7.6 items 1/3/7/8, 7.7, 8 slice 2). Earlier slice: `docs/superpowers/plans/2026-11-06-agent-home-shell-plan.md` (done, committed).

## Global Constraints

- Memory facts: four categories `profile`, `preferences`, `scope`, `recent`; `source` is `user` or `noticed`; provenance carries evidence ids and confidence (7.7).
- `create_memory` keeps refusing writes without `user_confirmed` (7.7). Noticed facts use a separate server-side write path.
- Noticed facts are saved automatically, with no confirmation. Editing a noticed fact makes it "You said" (6.9).
- The consolidation job never edits or deletes a "You said" fact. A conflict creates a noticed fact. It uses its own small budget counter, runs at most once per active learner per day, and does nothing when personalization is off or the model is unavailable (7.7).
- Personalization off: nothing new is noticed or stored, no memory is sent to the model, the page still shows what is stored with "Delete all" (6.9).
- Onboarding turns never count against the 20-per-day chat limit (7.6 item 1). Onboarding writes pace to both a memory fact and `LearningProfile.availability` (7.6 item 7).
- Tutor lead levels: "Lead every section", "Kick off each lesson", "Only when I ask" (6.4). Onboarding sets the starting level.
- Answer keys (`answer`, `explanation`) never enter a chat or consolidation prompt (spec 5, 7.6 item 3).
- Every new table is scoped by tenant and user, joins `operations/inventory.py` and memory export, and is covered by `test_deletion_inventory.py` (7.6 item 8, 7.7).
- Web rules (`application/web/AGENTS.md`): import UI only from `@/shared/ui`; tokens only (no raw hex, no `dark:`); every string through `t()` in all seven locales (`locales/{en,zh,de,fr,pl,uk,vi}/app.json`), then `npm run i18n:check`; accessible names and visible focus; real data only, unsupported actions hidden.
- Workspace rules: the tree is shared with another workstream whose uncommitted files stay untouched (`web/features/studio/builder/`, `web/features/product-shell/StudioShell.tsx`, `web/shared/blocks/`, and edits already in `web/locales/*/app.json`). Add locale keys without reformatting those files. **No commits unless the owner asks.** Each task ends with a checkpoint that lists its changed files. When commits are authorized, commit in the `application` submodule first, then update the root pointer.
- Backend test command, from `application/`: `& ..\runtime\Import-PlatformEnvironment.ps1 -TestDatabase; .venv\Scripts\python.exe -m pytest <paths> -q`. New backend tests reuse the `planner_db` fixture in `tests/platform/planner/conftest.py`.
- Migrations: 0022 (Task 1), 0023 (Task 4). Both are guarded like `0021_home_conversations.py` (inspect before add or create) because a fresh chain builds tables from live models.

## Review Focus

Most likely first. Each line names the task whose tests pin it.

1. **Personalization switched off** (before, during or after an action): no noticed fact, no remembered fact, no consolidation write, no memory in the model context, onboarding stores no facts. Tasks 1, 3, 5, 7.
2. **The model invents a preference**: `memory.remember` rejects any fact whose quoted evidence is not in the learner's own message. Task 3.
3. **Old data**: facts saved under `preference`, `user_fact`, `temporary` keep appearing in the right group after the migration, and the downgrade works. A learner who edits a noticed fact, then consolidation runs again: the edit stays and nothing duplicates. Tasks 1, 5.
4. **Double submits and retries**: `PUT /onboarding` twice, a double-clicked ✓ on a fact card, a consolidation job that runs again after its write committed. None may duplicate rows or dates. Tasks 2, 5, 7.
5. **Agent off or offline**: the onboarding flow and the memory page render and work when `/agent/status` says unavailable or fails. An existing learner (state not set, has enrollments) is not forced through onboarding. Tasks 6, 7.

---

## File Structure

Backend (`application/deeptutor/platform/`):

| File | Responsibility |
|---|---|
| `memory/models.py` (modify) | `CATEGORIES`, `SOURCES`, `MemoryFact.source`, `MemoryPreference.onboarding_state`, `MemoryNote`, `MemoryConsolidation` |
| `memory/guards.py` (create) | Banned-phrase guard ported from DeepTutor `consolidator/guards.py` |
| `memory/service.py` (modify) | Noticed and stated write paths, prompt read, delete-all, export |
| `memory/onboarding.py` (create) | Onboarding state, pace to availability, tutor lead level |
| `memory/notes.py` (create) | L2 note list, edit, delete, upsert |
| `memory/consolidation.py` (create) | Queueing rule, evidence, prompt, result parsing, apply, audit, dedupe |
| `agent/memory_recorder.py` (create) | Stages `memory.remember` facts for the write phase |
| `agent/consolidation_job.py` (create) | `ConsolidationHandler`, job kind, resource resolver |
| `agent/tools/builder.py`, `agent/loop.py`, `agent/policy.py`, `agent/tasks.py`, `agent/adapters.py`, `agent/router.py` (modify) | Tool, allowlist, output contract, write phase, context, registration |
| `planner/router.py`, `planner/schemas.py` (modify) | Routes and schemas |
| `worker.py`, `operations/inventory.py` (modify) | Queue step, deletion inventory |
| `platform_migrations/versions/0022_memory_l3.py`, `0023_memory_notes.py` (create) | Schema |

Web (`application/web/`):

| File | Responsibility |
|---|---|
| `features/learner-home/memory/{types,api,groups,evidence}.ts` | Memory data layer and pure grouping |
| `features/learner-home/memory/{MemoryItem,AgentMemoryPage}.tsx` | "What your agent knows" |
| `features/learner-home/onboarding/{steps,facts,useOnboarding}.ts` | Questions, answer-to-fact rules, state hook |
| `features/learner-home/onboarding/{FactCard,OnboardingFlow,StarterCard}.tsx` | Flow UI |
| `features/learner-home/AgentHomePage.tsx`, `AccountPage.tsx` (modify) | Show flow or starter card, link to the page |
| `app/(product)/account/memory/page.tsx` (create), `app/(platform)/privacy/page.tsx` (delete), `next.config.js`, `features/platform/planner/PlannerPages.tsx` (modify) | Route, redirect, retire the plain page |

---

### Task 1: L3 categories, source, noticed write path, prompt read

**Files:**
- Create: `deeptutor/platform/memory/guards.py`, `platform_migrations/versions/0022_memory_l3.py`
- Modify: `memory/models.py`, `memory/service.py`, `planner/schemas.py:53-56`, `agent/adapters.py:333-361`
- Test: `tests/platform/test_migrations_0022.py` (modeled on `test_migrations_0020.py`), `tests/platform/planner/test_memory_l3.py`; update `tests/platform/planner/test_controls.py:99` (category `preference` becomes `preferences`)

**Interfaces:**
- Produces (`memory/models.py`): `CATEGORIES = ("profile","preferences","scope","recent")`; `MemoryFact.source: str` (`String(10)`, default and server default `"user"`); `MemoryPreference.onboarding_state: str | None` (`String(10)`, null, values `done` or `skipped`).
- Produces (`memory/guards.py`): `BANNED_PHRASES: tuple[str, ...]` (copy DeepTutor's list verbatim) and `has_banned(text: str) -> bool` (a banned phrase outside 「…」 or "…" quotes).
- Produces (`memory/service.py`):
  - `MAX_NOTICED = 100`
  - `record_noticed(session, actor, *, category: str, text: str, evidence: list[dict], confidence: float, conflicts_with: UUID | None = None) -> dict | None` — `None` means nothing was written.
  - `remember_stated(session, actor, *, category: str, text: str, task_id: UUID) -> dict | None`
  - `prompt_facts(session, actor, limit: int = 100) -> list[dict]` — items `{"text","category","source"}`, read-only (no advisory lock), `[]` when personalization is off.
- Consumes: `preferences`, `personalization_enabled`, `view`, `owned` as today.

- [x] **Step 1: Write the failing tests**

`test_migrations_0022.py`:
- `test_upgrade_remaps_legacy_categories_and_adds_source` — on a schema stamped at 0021 holding rows with `preference`, `user_fact`, `temporary`, upgrade yields `preferences`, `profile`, `recent`, all with `source == "user"`, and `platform_memory_preferences.onboarding_state` exists and is null.
- `test_upgrade_is_safe_on_a_fresh_chain` — running the migration where the columns already exist does not raise.
- `test_downgrade_restores_legacy_categories_and_drops_noticed_rows` — downgrade maps back (`scope` becomes `user_fact`), deletes `source == "noticed"` rows, drops both columns.

`test_memory_l3.py` (names and assertions):
- `test_create_memory_accepts_the_four_categories_and_rejects_legacy_ones` — POST `/memory` with each new category returns 201 with `source == "user"`; `preference` returns 422.
- `test_record_noticed_stores_an_unconfirmed_noticed_fact_with_evidence` — row has `source == "noticed"`, `user_confirmed is False`, `provenance["evidence"] == evidence`, `provenance["rule_version"] == "consolidator-v1"`, `confidence` as given.
- `test_record_noticed_does_nothing_when_personalization_is_off` — returns `None`, zero rows.
- `test_record_noticed_skips_a_duplicate_of_any_fact` — a normalized duplicate (case and whitespace) of a "You said" fact or an earlier noticed fact returns `None`, row count unchanged.
- `test_record_noticed_rejects_banned_phrases_and_bad_input` — "truly passionate about decorators" returns `None`; a quoted phrase ("they said 'always'") is accepted; unknown category, empty text, text over 2000 characters and more than 10 evidence items raise `PlatformError("validation_error")`; `confidence` outside (0, 1] raises.
- `test_record_noticed_stops_at_the_cap` — with 100 noticed facts the next returns `None`; "You said" facts do not count.
- `test_conflict_fact_references_the_user_fact_and_leaves_it_unchanged` — `conflicts_with=<id>` stores `provenance["conflicts_with"]`; the referenced fact's text, `source` and revision are unchanged; a `conflicts_with` id owned by another user raises `not_found`.
- `test_correct_memory_turns_a_noticed_fact_into_you_said` — PATCH on a noticed fact sets `source == "user"`, `user_confirmed is True`, bumps revision.
- `test_remember_stated_saves_a_you_said_fact_with_task_provenance` — `source == "user"`, `provenance["task_id"]` set, `None` when off, `None` for a duplicate.
- `test_prompt_facts_returns_user_and_noticed_facts_only_when_on` — both sources present with `source` field; `[]` when off; honors `limit`; another learner's facts never appear.
- `test_tutor_context_uses_prompt_facts` — a noticed fact appears in the `tutor` task context `memory`; with personalization off the list is empty.
- `test_export_includes_source` — each export item carries `source`.

- [x] **Step 2: Run to confirm they fail**

Run: `...pytest tests/platform/test_migrations_0022.py tests/platform/planner/test_memory_l3.py -q`
Expected: FAIL (missing names and columns).

- [x] **Step 3: Implement**
  - Migration `0022_memory_l3` (down revision `0021_home_conversations`): add `platform_memory_facts.source` (`String(10)`, not null, server default `user`), add `platform_memory_preferences.onboarding_state`, remap categories with one `UPDATE ... CASE`.
  - `record_noticed` takes the same advisory lock as `preferences()`, so the cap and the duplicate check cannot race. Normalize with `" ".join(text.casefold().split())`.
  - `MemoryInput.category` becomes `Literal["profile","preferences","scope","recent"]`, default `"preferences"`.
  - `guards.has_banned`: port the quote-aware regex from `deeptutor/services/memory/consolidator/guards.py`. Do not import that package (it is file-based).
  - In `agent/adapters.py`, replace the inline `MemoryFact` query with `prompt_facts` (the read helper must not call `preferences()`, which takes a lock the heartbeat would deadlock on).

- [x] **Step 4: Run to confirm they pass**

Run: `...pytest tests/platform/test_migrations_0022.py tests/platform/planner -q`
Expected: PASS (existing planner tests still green).

- [x] **Step 5: Checkpoint** — `git status` in `application/`; list changed files. No commit unless authorized.

---

### Task 2: Onboarding state, pace and lead level API

**Files:**
- Create: `deeptutor/platform/memory/onboarding.py`
- Modify: `planner/router.py`, `planner/schemas.py`
- Test: `tests/platform/planner/test_onboarding.py`

**Interfaces:**
- Consumes: `preferences(session, actor)` (advisory lock, creates the row), `planner.service.profile(session, actor, data=None, expected=None)`.
- Produces (`memory/onboarding.py`):
  - `TUTOR_LEAD_LEVELS = ("lead_every_section", "kick_off_each_lesson", "only_when_asked")`, `PACE_WEEKS = 12`
  - `onboarding_view(session, actor) -> dict` returning `{"state": "done" | "skipped" | None, "tutor_lead": str | None}` (`tutor_lead` read from `LearningProfile.preferences["tutor_lead"]`; read-only, no row is created)
  - `finish_onboarding(session, actor, *, state: str, pace: dict | None, tutor_lead: str | None) -> dict` (same shape as the view)
- Produces (schemas): `Pace(minutes: int 5..480, weekdays: list[int] unique, 1..7 items, each 0..6, Monday is 0)`; `OnboardingInput(state: Literal["done","skipped"], pace: Pace | None = None, tutor_lead: Literal[TUTOR_LEAD_LEVELS] | None = None)`, strict; `skipped` with a pace or lead level is a validation error.
- Produces (routes): `GET /api/v1/onboarding`, `PUT /api/v1/onboarding`.

- [x] **Step 1: Write the failing tests** (`test_onboarding.py`, HTTP through the app client the other planner tests use)
- `test_new_learner_state_is_null` — GET returns `{"state": None, "tutor_lead": None}` and creates no preference row.
- `test_done_with_pace_writes_twelve_weeks_of_availability_on_chosen_weekdays` — PUT `{state:"done", pace:{minutes:30, weekdays:[0,2,4]}}`; `GET /learning-profile` availability has only Monday, Wednesday and Friday dates, each `minutes == 30`, none before today's UTC date, last date within 84 days, dates unique.
- `test_done_keeps_existing_profile_preferences_and_sets_tutor_lead` — a profile with `{"time_zone": "Europe/Berlin"}` keeps it; `preferences["tutor_lead"] == "kick_off_each_lesson"`; profile revision increases by exactly 1 per PUT.
- `test_put_twice_replaces_instead_of_appending` — second PUT with other weekdays leaves only the new weekdays; no duplicate dates; state stays `done`.
- `test_skipped_then_done_is_allowed` — the starter card can start onboarding later.
- `test_skipped_with_pace_or_lead_is_422` and `test_bad_weekday_or_minutes_is_422`.
- `test_state_is_per_learner` — a second learner still reads `None`.
- `test_unauthenticated_is_401` and `test_put_requires_csrf_like_other_writes`.
- `test_onboarding_works_with_personalization_off` — pace and lead level are settings, not memory; PUT succeeds with the switch off.
- `test_concurrent_finish_calls_leave_one_consistent_profile` — two sessions finish at once; the advisory lock gives one winner at a time, availability has no duplicate dates.

- [x] **Step 2: Run to confirm they fail.** Expected: FAIL (404 on `/onboarding`).
- [x] **Step 3: Implement.** Dates run from the UTC date of "now" for `PACE_WEEKS * 7` days, filtered to the chosen weekdays (the planner rejects past dates against UTC). Write through `planner.service.profile` so revision and locking rules stay in one place: read the profile, then call it with `expected=<current revision>` and the merged data.
- [x] **Step 4: Run** `...pytest tests/platform/planner/test_onboarding.py tests/platform/planner -q`. Expected: PASS.
- [x] **Step 5: Checkpoint** (list changed files).

---

### Task 3: `memory.remember` tool and memory in the home context

**Files:**
- Create: `deeptutor/platform/agent/memory_recorder.py`
- Modify: `agent/tools/builder.py` (tool + `build_agent_tools`), `agent/loop.py` (`PLATFORM_TOOL_ALLOWLIST["home_chat"]`), `agent/policy.py` (`validate_output`), `agent/tasks.py` (`_run_tool_task`, `write`), `agent/adapters.py` (`_home_context`, `_fit_home_context`)
- Test: `tests/platform/agent/test_home_memory.py`

**Interfaces:**
- Consumes: Task 1 `remember_stated`, `prompt_facts`, `CATEGORIES`.
- Produces (`agent/memory_recorder.py`): `MAX_REMEMBERED = 3`; `class MemoryRecorder(message: str, enabled: bool)` with `stage(category: str, text: str, quote: str) -> None` (raises `ValueError` with a short reason) and `facts: list[dict]` (`{"category","text","quote"}`).
  - Rules: `enabled` false rejects; category only `profile`, `preferences` or `scope` (`recent` belongs to the consolidator); `text` 1..300 chars; `quote` 3..300 chars and, after casefold and whitespace collapse, a substring of the learner's message; a repeat of the same normalized text in one task is dropped silently; the fourth fact is rejected.
- Produces (tool): `memory.remember(category: enum, text: string, quote: string)`; success text "Noted. It is saved to the learner's memory after this reply."; failure `ToolResult(success=False)` naming the reason.
- Produces (context): `_home_context` adds `"memory": prompt_facts(...)` and `"personalization": bool`. `_fit_home_context` trims memory after history and before profile.
- Produces (output): a `home_chat` output may carry `"remembered": [{"category","text"}]` (at most 3); the write phase stores each through `remember_stated` and rewrites `output["remembered"]` to what was actually stored.

- [x] **Step 1: Write the failing tests** (`test_home_memory.py`, in the style of `test_home_chat.py`)
- `test_recorder_accepts_a_quote_found_in_the_message` — message "I prefer worked examples, not long reading", quote "prefer worked examples" is staged; quote with different case and extra spaces also.
- `test_recorder_rejects_a_quote_the_learner_never_wrote` — a staged fact whose quote is absent raises `ValueError`; `facts == []`.
- `test_recorder_rejects_off_recent_overlong_and_fourth` — `enabled=False`, category `recent`, text of 301 characters, and a fourth fact each rejected.
- `test_only_home_chat_gets_the_tool` — `build_agent_tools("home_chat", ...)` includes `memory.remember`; `learner_chat`, `tutor`, `outline`, `draft_blocks` do not; `authorize_tool_call("home_chat","memory.remember")` is true and false for `learner_chat`.
- `test_home_context_carries_memory_and_the_switch` — with two facts, context `memory` lists both with `source`; with personalization off `memory == []` and `personalization is False`; the context builder creates no `MemoryPreference` row.
- `test_home_context_never_contains_answer_keys_with_memory_present` — keep the existing `_keys` scan green with memory present.
- `test_home_context_trims_memory_before_profile_and_stays_under_the_cap` — 100 facts of 200 characters plus a profile: the fitted context is at most `HOME_CONTEXT_MAX_CHARS`; profile entries survive; message untouched.
- `test_validate_output_allows_remembered_only_for_home_chat` — `{"text","remembered":[...]}` valid for `home_chat`, invalid for `learner_chat`; four items invalid; extra keys inside an item invalid.
- `test_a_scripted_home_turn_saves_what_the_learner_stated` — a scripted tool loop calls `memory.remember` with a true quote; after the job writes, `GET /memory` lists one fact `source == "user"`, `provenance["task_id"]` equals the task id, and the task output `remembered` has one item.
- `test_a_scripted_home_turn_with_an_invented_quote_saves_nothing` — same script, false quote: zero facts, the model received the failure text, the turn still completes.
- `test_switching_personalization_off_before_the_write_phase_saves_nothing` — staged facts are dropped, `output["remembered"] == []`.
- `test_write_phase_replay_does_not_duplicate` — running `write` twice leaves one fact.

- [x] **Step 2: Run to confirm they fail.**
- [x] **Step 3: Implement.** The recorder lives next to `ProposalRecorder`'s pattern: the tool never writes; `_run_tool_task` builds `MemoryRecorder(message, enabled=context["personalization"])` for `home_chat` and puts `remembered` into the output; `write()` stores facts after re-authorizing and after re-reading the switch.
- [x] **Step 4: Run** `...pytest tests/platform/agent/test_home_memory.py tests/platform/agent/test_home_chat.py tests/platform/agent/test_home_conversations.py -q`. Expected: PASS.
- [x] **Step 5: Checkpoint.**

---

### Task 4: L2 notes, consolidation ledger, delete all, export, deletion inventory

**Files:**
- Create: `deeptutor/platform/memory/notes.py`, `platform_migrations/versions/0023_memory_notes.py`
- Modify: `memory/models.py`, `memory/service.py` (`delete_all_memory`, `export_memory`), `planner/router.py`, `planner/schemas.py`, `operations/inventory.py`
- Test: `tests/platform/planner/test_memory_notes.py`; extend `tests/platform/operations/test_deletion_inventory.py`

**Interfaces:**
- Produces (models):
  - `MemoryNote`: `platform_memory_notes(id, tenant_id, user_id, enrollment_id, text String(2000), sources JSONB list of {"kind","id"}, edited_by_user bool default false, revision int default 1, created_at, updated_at)`, unique `(tenant_id, user_id, enrollment_id)`. No foreign key to enrollments (like `MemoryFact`).
  - `MemoryConsolidation`: `platform_memory_consolidations(id, tenant_id, user_id, day Date, state String(10) in queued|done|skipped|failed, evidence_through DateTime(tz) null, usage JSONB default {}, reason String(40) null, created_at)`, unique `(tenant_id, user_id, day)`.
- Produces (`memory/notes.py`): `list_notes(session, actor) -> list[dict]`; `correct_note(session, actor, note_id: UUID, expected: int, text: str) -> dict` (sets `edited_by_user`); `delete_note(session, actor, note_id: UUID) -> None`; `upsert_note(session, actor, enrollment_id: UUID, text: str, sources: list[dict]) -> dict | None` (server-side; `None` when personalization is off or the note is `edited_by_user`).
- Produces (`memory/service.py`): `delete_all_memory(session, actor) -> dict` (`{"facts": n, "notes": n}`, leaves `MemoryPreference` and the ledger); `export_memory` adds `"notes"` (schema_version stays 1, the field is additive).
- Produces (routes): `GET /memory/notes`, `PATCH /memory/notes/{id}` (If-Match revision, body `{"text"}` 1..2000), `DELETE /memory/notes/{id}` (204), `DELETE /memory` (200 with counts).

- [x] **Step 1: Write the failing tests**
- `test_notes_are_listed_edited_and_deleted_by_their_owner_only` — another learner gets 404 on PATCH and DELETE and sees none in the list.
- `test_patch_needs_the_current_revision` — a stale `If-Match` gives 409 `revision_conflict`.
- `test_upsert_note_replaces_the_text_for_the_same_enrollment` — one row, revision increments, `sources` replaced.
- `test_upsert_note_skips_a_note_the_learner_edited_and_when_personalization_is_off` — returns `None`, text unchanged.
- `test_delete_all_removes_facts_and_notes_but_keeps_the_switch_and_other_learners` — counts returned; `onboarding_state` and `personalization` unchanged.
- `test_export_includes_notes_and_facts_with_source`.
- `test_migration_0023_creates_both_tables_and_downgrades` (add to a new `test_migrations_0023.py` in the 0020 style).
- In `test_deletion_inventory.py`: `test_deleting_subject_removes_memory_notes_and_consolidations`; and `test_every_table_referencing_a_user_is_reconciled_or_listed` passes with both tables in `DIRECT` (`"platform_memory_notes": "user_id"`, `"platform_memory_consolidations": "user_id"`).

- [x] **Step 2: Run to confirm they fail.**
- [x] **Step 3: Implement** the models, migration 0023 (down revision `0022_memory_l3`), service functions, routes and inventory entries.
- [x] **Step 4: Run** `...pytest tests/platform/planner/test_memory_notes.py tests/platform/test_migrations_0023.py tests/platform/operations -q`. Expected: PASS.
- [x] **Step 5: Checkpoint.**

---

### Task 5: Consolidation job

**Files:**
- Create: `deeptutor/platform/memory/consolidation.py`, `deeptutor/platform/agent/consolidation_job.py`
- Modify: `agent/router.py:172-187` (register handler and resolver), `worker.py` (`queue_consolidations` in `run_cycle`), `PlatformSettings` (new settings)
- Test: `tests/platform/planner/test_memory_consolidation.py`

**Interfaces:**
- Consumes: Task 1 `record_noticed`, `has_banned`, `CATEGORIES`, `MAX_NOTICED`; Task 4 `upsert_note`, `MemoryConsolidation`, `MemoryNote`; `jobs.service.enqueue_job`; `PhasedJobHandler`; `gateway.completion` (an async `(prompt, system) -> str`) and `gateway.policy.enabled`.
- Produces (`memory/consolidation.py`):
  - `IDLE_MINUTES = 30`; settings `PLATFORM_MEMORY_CONSOLIDATIONS_PER_DAY` (default 1) and `PLATFORM_MEMORY_CONSOLIDATION_MAX_CHARS` (default 12000).
  - `queue_consolidations(session, *, now: datetime | None = None, limit: int = 50) -> int`
  - `collect_evidence(session, actor, since: datetime | None) -> dict` — bounded lists `attempts`, `evidence`, `activity`, `chats`, each row `{"id","kind","at", ...}` with no answers, explanations or quiz content; `chats` are the learner's own `home_chat` messages clipped to 500 characters.
  - `build_prompt(evidence: dict, facts: list[dict], notes: list[dict]) -> tuple[str, str]` (system, prompt), at most `MAX_CHARS` characters. Start the wording from DeepTutor's `consolidator/prompts/en/update_l2.yaml` and `update_l3.yaml` (spec section 9).
  - `parse_result(text: str) -> dict` — strict JSON `{"notes":[{"enrollment_id","text","sources"}],"noticed":[{"category","text","evidence","confidence","conflicts_with"}]}`; raises `ValueError` on anything else.
  - `apply_result(session, actor, result: dict, evidence: dict) -> dict` — returns counts `{"notes","noticed","dropped"}`. At most 3 notes and 5 noticed facts per run. An item is dropped when it cites no evidence, cites an id not in `evidence`, contains a banned phrase, or has a note text over 600 characters.
  - `audit_and_dedupe(session, actor) -> dict` — deterministic. Removes noticed facts whose cited evidence rows no longer exist, and noticed facts that duplicate a "You said" fact or an older noticed fact. Never touches `source == "user"`.
- Produces (`agent/consolidation_job.py`): `JOB_KIND = "memory.consolidate.v1"`; `class ConsolidationHandler(PhasedJobHandler)` with `load`, `run`, `write`; `resolve_memory_subject(session, actor, subject_id) -> ResolvedResource` (kind `memory_subject`, allowed action `agent.run`).
- Queueing rule: a learner is queued when the agent is enabled (`AgentPolicy.from_environment().enabled`), personalization is on, they have an L1 row newer than their last ledger `evidence_through`, the newest such row is at least `IDLE_MINUTES` old, and no ledger row exists for today's UTC date. The ledger row and the job are inserted in one savepoint with `ON CONFLICT DO NOTHING` on `(tenant_id, user_id, day)`, idempotency key `consolidate:{user_id}:{day}`. A learner with personalization off is never queued. The chat daily cap is not read or written: the ledger row is the separate budget counter.

- [x] **Step 1: Write the failing tests** (`test_memory_consolidation.py`; scripted `completion` returns canned JSON)
- Queueing: `test_queues_one_job_when_a_session_has_gone_idle` (evidence 31 minutes old gives 1 job and a `queued` ledger row); `test_does_not_queue_while_the_session_is_recent` (5 minutes old gives 0); `test_queues_at_most_once_per_day`; `test_does_not_queue_without_new_evidence` (older than `evidence_through` gives 0); `test_does_not_queue_when_personalization_is_off`; `test_does_not_queue_when_the_agent_is_disabled`; `test_two_workers_queueing_at_once_create_one_job`.
- Evidence and prompt: `test_prompt_never_contains_answer_keys_or_quiz_content` (a lesson whose quiz block has the answer string "Z9-secret-answer": the string is absent from system and prompt); `test_prompt_is_capped_and_scoped_to_the_learner` (another learner's rows never appear).
- Apply: `test_a_run_writes_a_note_and_noticed_facts_with_evidence_and_closes_the_ledger` (ledger `done`, `evidence_through` set, `usage` has `input_chars` and `output_chars`); `test_items_citing_unknown_evidence_are_dropped`; `test_banned_phrases_are_dropped_and_the_rest_apply`; `test_you_said_facts_are_never_edited_or_deleted` (a user fact "I am a beginner" stays byte-identical and at its revision); `test_a_conflict_becomes_a_noticed_fact_that_names_the_user_fact` (`provenance["conflicts_with"]` equals the user fact id); `test_an_edited_noticed_fact_survives_the_next_run_without_a_duplicate` (the edit made it "You said", the model proposes the same text, nothing new is written); `test_a_note_the_learner_edited_is_not_rewritten`.
- Failure and safety: `test_invalid_json_marks_the_ledger_failed_and_changes_nothing`; `test_disabled_agent_or_missing_completion_skips_with_a_reason_and_no_error` (ledger `skipped`, `reason` set, no rows); `test_personalization_turned_off_before_write_writes_nothing` (ledger `skipped`); `test_a_retried_job_after_a_committed_write_is_a_no_op`; `test_revoked_access_before_write_writes_nothing`.
- Audit and dedupe: `test_audit_removes_noticed_facts_whose_evidence_is_gone_and_keeps_user_facts`; `test_dedupe_removes_a_noticed_duplicate_of_a_user_fact`.
- Wiring: `test_worker_cycle_queues_and_runs_a_consolidation` (one `run_cycle` with the scripted gateway ends with the ledger `done`); `test_chat_daily_cap_is_unaffected` (starting a `home_chat` task after a consolidation counts only chat tasks).

- [x] **Step 2: Run to confirm they fail.**
- [x] **Step 3: Implement.**
  - The three modes of DeepTutor's consolidator map to: update (one model call), audit and deduplicate (code, `audit_and_dedupe`, run in the write phase before applying).
  - `load` re-authorizes, reads the ledger row, and decides skip reasons (`agent_disabled`, `no_model`, `personalization_off`); it returns plain data only. `run` makes one bounded model call (timeout at most 45 seconds, under the 60-second lease) with no session. `write` locks the job and ledger rows, re-authorizes, re-reads the switch, then applies. Copy the async-call and error handling from `AgentTaskHandler._run_tool_task`.
  - Estimated usage uses `len(prompt)+len(system)` and `len(text)` characters, as `QuizGenerateTool` does.
- [x] **Step 4: Run** `...pytest tests/platform/planner/test_memory_consolidation.py tests/platform/jobs -q`. Expected: PASS.
- [x] **Step 5: Checkpoint.**

---

### Task 6: "What your agent knows" page

**Files:**
- Create: `web/features/learner-home/memory/{types.ts,api.ts,groups.ts,evidence.ts,MemoryItem.tsx,AgentMemoryPage.tsx}`, `web/app/(product)/account/memory/page.tsx`
- Delete: `web/app/(platform)/privacy/page.tsx`; remove `PrivacyPage` (and its now-unused `Memory` imports) from `web/features/platform/planner/PlannerPages.tsx`
- Modify: `web/next.config.js` (redirect `/privacy` to `/account/memory`), `web/features/learner-home/AccountPage.tsx` (link), `web/features/app-shell/nav.ts` if `/account/memory` does not already resolve to the Learn mode, locale files
- Test: `web/features/learner-home/memory/*.test.ts(x)` (next to the code, matching the Slice 1 test layout)

**Interfaces:**
- Consumes: backend routes from Tasks 1, 2 and 4; `platformFetch` and `PageResult`; `fetchEnrollmentSummaries`, `fetchAccessibleCourses`, `courseTitle`, `enrollmentForCourse` from `../api`; `fetchLearningProfile`.
- Produces (`types.ts`): `MemoryCategory`; `MemoryFactView {id, category, text, source: "user" | "noticed", confidence, provenance, revision, updated_at}`; `MemoryNoteView {id, enrollment_id, text, sources, edited_by_user, revision, updated_at}`; `TutorLead`.
- Produces (`api.ts`, uncached): `fetchMemory(): Promise<MemoryFactView[]>` (follows `next_cursor` until exhausted, at most 5 pages of 100), `fetchMemoryNotes()`, `fetchMemoryPreferences()`, `setPersonalization(on: boolean)`, `createFact(input: {category; text})` (POST with `user_confirmed: true`), `correctFact(fact, input)` (PATCH with `revision`), `deleteFact(id)`, `correctNote(note, text)`, `deleteNote(id)`, `deleteAllMemory()`, `exportMemory()`, `setTutorLead(level)` (read the profile, then `PUT /learning-profile` with its revision, `preferences` merged).
- Produces (`groups.ts`): `groupMemory(facts: MemoryFactView[], notes: MemoryNoteView[]) -> { about: MemoryFactView[]; learning: MemoryFactView[]; lately: { facts: MemoryFactView[]; notes: MemoryNoteView[] } }` (`about` is `profile` and `scope`; `learning` is `preferences`; `lately` is `recent` plus notes; each list newest first).
- Produces (`evidence.ts`): `describeEvidence(provenance, t) -> string | null` ("From 3 quiz attempts"), built from the evidence kinds with i18next plural keys (follow how existing locale keys do `_one`/`_other`).

The page has three groups in this slice: **About you**, **How you like to learn** (a tutor lead select above the preference facts) and **Lately** (recent facts plus one note per course, titled by course). **What you know** appears in Slice 5, so it is omitted, not stubbed.

- [x] **Step 1: Write the failing tests**
- `groupMemory splits by category and sorts newest first` (pure).
- `describeEvidence names the kinds and counts, and returns null for a user fact`.
- `renders the three groups with You said and Noticed labels` — a noticed fact shows its evidence line; a user fact does not.
- `editing a noticed fact says it will become You said, saves via PATCH with the revision, and shows the You said label`.
- `delete asks for confirmation and removes the item only after the DELETE succeeds`.
- `adding a fact posts a confirmed fact in the chosen category`.
- `the personalization switch calls PUT /memory/preferences and the page keeps listing stored items when off`.
- `Delete all asks for confirmation, calls DELETE /memory and empties every group`.
- `export downloads /memory/export as a JSON file`.
- `changing the tutor lead level sends the profile revision and keeps other preferences`.
- `a failed request shows an alert and keeps the item on screen`.
- `the page works when /agent/status fails` — the page never calls `fetchAgentStatus`; assert it is not requested.
- `an empty memory shows the honest empty state with a link that starts onboarding` (links to `/learn/today`).
- A nav test: `/account/memory` stays in the Learn mode.

- [x] **Step 2: Run** `npx vitest run features/learner-home/memory --maxWorkers=2 --testTimeout=30000`. Expected: FAIL.
- [x] **Step 3: Implement** the data layer, grouping, components and route. Items use `@/shared/ui` only; the edit form is inline; confirmation uses the confirm pattern already used by `HomeHistory` or `shared/ui` (check before choosing). Every string goes through `t()` and into all seven locales.
- [x] **Step 4: Run** the same command, then `npm run typecheck`, `npx eslint <changed files>`, `npm run i18n:check`, `npm run architecture:check`. Expected: PASS.
- [x] **Step 5: Visual check** at 1440, 1024 and 390 wide with a seeded learner (facts of each source, a note, long text, no horizontal scroll). Save captures in `.ui-audit-redesign/check/`. Checkpoint.

---

### Task 7: Onboarding flow

**Files:**
- Create: `web/features/learner-home/onboarding/{steps.ts,facts.ts,useOnboarding.ts,FactCard.tsx,OnboardingFlow.tsx,StarterCard.tsx}`
- Modify: `web/features/learner-home/AgentHomePage.tsx`, locale files
- Test: `web/features/learner-home/onboarding/*.test.ts(x)`, extend the existing `AgentHomePage` test

**Interfaces:**
- Consumes: Task 2 routes; Task 6 `createFact`, `correctFact`; `fetchMemoryPreferences`; existing `fetchEnrollmentSummaries`, `fetchGoals`.
- Produces (`steps.ts`): `STEPS: { id: "background" | "goal" | "pace" | "style" | "lead"; ... }[]` in the spec's order. `background` and `goal` are free text up to 300 characters; `pace` is minutes chips (15, 30, 45, 60, 90) plus weekday toggles; `style` is multi-select chips (reading, examples, practice first); `lead` is a radio group of the three levels. Every step has "Skip this question".
- Produces (`facts.ts`): `factFor(step, answer, t) -> { category: MemoryCategory; text: string } | null` — `background` gives `profile` (text as written), `goal` gives `scope`, `pace` gives `preferences` ("I study 30 minutes a day on Mon, Wed and Fri."), `style` gives `preferences`; `lead` gives `null` (a setting, not a fact). Empty or skipped answers give `null`.
- Produces (`useOnboarding.ts`): `useOnboarding(): { status: "loading" | "pending" | "done" | "skipped" | "unavailable"; tutorLead; finish(input): Promise<void>; skip(): Promise<void> }`.
- Produces: `shouldAutoStart({ state, enrollments, goals, conversations }) -> boolean` — true only when state is `null` and the learner has no enrollments, no goals and no home conversations.
- Home behavior:
  - Auto-start: a new learner sees the greeting and the flow instead of the composer and cards.
  - State `skipped`, or `null` for a learner who already has enrollments or goals, sees the normal home plus the "Tell me about yourself" starter card, which opens the flow.
  - Status `unavailable` (the request failed) behaves like `done`: the home is never blocked.
  - Personalization off: the flow asks only the pace and lead questions, with one line saying answers about background and goals are not stored while personalization is off.
  - Each answer appears as a learner bubble, then a card "Got it: <fact>" with ✓ and Edit. ✓ calls `createFact` once and shows a saved state (button disabled while busy); Edit changes the text inline first. Facts not confirmed when the learner finishes are not stored. Finish calls `PUT /onboarding` with `state: "done"`, the pace if its card was confirmed, and the lead level if chosen. "Skip for now" calls it with `state: "skipped"`.
  - The flow makes no model call and does not read `/agent/status`, so it behaves the same offline.

- [x] **Step 1: Write the failing tests**
- `factFor maps each step to its category and text, and returns null for lead and skipped answers`.
- `shouldAutoStart is true only for a brand-new learner`.
- `a new learner sees the flow instead of the cards and composer`.
- `an existing learner with no onboarding state sees the starter card, and it opens the flow`.
- `a skipped learner sees the starter card; done and unavailable show neither`.
- `confirming a card posts one confirmed fact; a double click posts once`.
- `editing a card changes the text that is stored`.
- `an unconfirmed fact is never posted`.
- `finishing sends done with pace and lead level; pace is omitted when its card was not confirmed`.
- `skip sends skipped and lands on the home with the starter card`.
- `with personalization off only pace and lead are asked and no fact is posted`.
- `the flow works when /agent/status fails or says unavailable` — asserts `/agent/status` is never required to finish.
- `a failed createFact keeps the card and shows an alert; the learner can retry`.
- `answers longer than 300 characters are blocked in the field`.

- [x] **Step 2: Run** `npx vitest run features/learner-home --maxWorkers=2 --testTimeout=30000`. Expected: the new tests FAIL, existing home tests PASS.
- [x] **Step 3: Implement.** Use the same bubble roles as `AgentHomePage` so the flow reads as the same conversation. Keep new state out of `useLearnerChat`. Copy goes through `t()` into all seven locales.
- [x] **Step 4: Run** the same command, then `npm run typecheck`, `npx eslint <changed files>`, `npm run i18n:check`. Expected: PASS.
- [x] **Step 5: Visual check** at 1440, 1024, 390 and 320 wide (the answer controls stay on screen; no horizontal scroll; keyboard order reaches ✓, Edit and Skip). Save captures in `.ui-audit-redesign/check/`. Checkpoint.

---

### Task 8: End-to-end contract and gates

**Files:**
- Create: `tests/platform/agent/test_onboarding_memory_seam.py`
- Modify: `docs/superpowers/plans/2026-11-06-onboarding-memory-plan.md` (tick the steps)

- [x] **Step 1: Write the seam test** (HTTP, verified session, CSRF as the web sends it):
`test_a_new_learner_onboards_and_the_agent_sees_it` — GET `/onboarding` is null; POST two confirmed facts (`profile`, `scope`); PUT `/onboarding` done with a pace and `kick_off_each_lesson`; then
  - `GET /learning-profile` shows availability and `tutor_lead`;
  - `GET /memory` lists both facts as `source == "user"`;
  - `AgentContextAdapter().build(session, actor, "home_chat", inputs)` returns both facts in `memory` and `tutor_lead` in `profile`;
  - after `PUT /memory/preferences` with `personalization: false`, the context `memory` is empty and `GET /memory` still lists both facts;
  - `GET /memory/export` contains the facts;
  - `DELETE /memory` empties both lists.

  Second test: `test_onboarding_calls_do_not_count_against_the_daily_chat_cap` — after `PUT /onboarding` and two `POST /memory` calls, exactly 20 `home_chat` tasks still start and the 21st is refused with `rate_limited`.
- [x] **Step 2: Run it.** Expected: PASS.
- [x] **Step 3: Backend gate**, one run in the foreground (about 32 minutes): `...pytest tests/platform -q`. Expected: all pass (the one environment skip is expected).
- [x] **Step 4: Migrate the dev database** `mytutoros_e2e` to `0023_memory_notes` with the repo's Alembic command and check `GET /api/v1/onboarding` against a freshly started API on the dev port. The API on port 8200 predates migration 0021 and must be restarted by its owner.
- [x] **Step 5: Web gate**: `npm run check:fast` from `web/`. The known studio canvas benchmark failure belongs to another workstream and passes in isolation.
- [x] **Step 6: Real flow check** with a learner account whose email is verified: open `/learn/today` as a new learner, finish onboarding, open `/account/memory`, confirm the facts appear as "You said". Record screenshots in `.ui-audit-redesign/check/`. Live model runs need external credentials and are outside this check; the consolidation and `memory.remember` paths are covered by the scripted tests.
- [x] **Step 7: Checkpoint** with the complete changed-file list and the gate output summary.

**Gate results (2026-11-06).**

- Seam tests: 2 passed on PostgreSQL.
- Backend gate, `tests/platform`: 801 passed, 1 failed, 6 skipped. It ran against a throwaway in-memory PostgreSQL because the shared test database had very slow disk syncs. The one failure (`test_account_deletion_removes_personal_paths_and_retains_organization_paths`) and four of the skips need the S3 and ledger environment. With `runtime/platform.env` imported (database URLs kept on the throwaway), those tests pass (7 passed, 2 skipped). The two remaining skips need explicit opt-in variables (`PLATFORM_TEST_CLAMAV_READY`, `PLATFORM_TEST_PG_CONTAINER`).
- The first full run found real defects that the earlier runs never reached: the consolidation queue query used the wrong union column names, a conflicting insert was counted as queued, and three test helpers were wrong. All are fixed.
- Dev database `mytutoros_e2e` is at `0023_memory_notes`. A fresh API on port 8210 (not the owner's 8200) returned `{"state": null, "tutor_lead": null}` for a new learner.
- Web gate: tokens, contracts, architecture, typecheck, node tests and i18n parity pass. 705 of 706 unit tests pass; the failure is the known studio canvas benchmark (569 ms against a 500 ms budget under load), which passes in isolation (9 of 9). `npm run lint` has 0 errors, and the changed learner-home files have no warnings.
- Real flow check (Playwright against the fresh API and a dev web server on port 3210): 29 of 29 checks passed. Captures are in `.ui-audit-redesign/check/onboarding-*.png` and the report is `onboarding-report.json`.

---

## Deferred (ledger, not part of this slice)

- Lesson chat gets `memory.remember` and the L2 note in its prompt in Slice 3. `learner_chat` stays read-only until then.
- Retrieval indexing of chat messages and L2 notes belongs to Slice 4. The concept map and the "What you know" group belong to Slice 5.
- The pace fact and `LearningProfile.availability` are written together once. Editing the fact later does not change the schedule; the schedule lives under Plans.
- `memory.remember` saves silently apart from the agent's own reply. A visible "saved to memory" note in the thread is a later polish item.
- Onboarding is a guided flow, not a model-led interview. If the owner wants a model-led interview, it becomes a new `onboarding_chat` task type that is exempt from the daily cap and reuses the same fact cards.

## Self-review against the spec

- 6.2 onboarding (questions, confirmation cards, only confirmed facts stored, skippable with starter card, offline form, no stuck first screen): Task 7. Pace to both fact and availability (7.6 item 7): Tasks 2 and 7.
- 6.4 lead level set at onboarding: Tasks 2 and 7; shown and changed on the page: Task 6.
- 6.9 page, labels, evidence, edit turns noticed into "You said", personalization master switch, "Delete all", offline: Tasks 1, 4, 6. The concept map group is deferred to Slice 5 as the spec's slice 2 says.
- 7.6 item 1 onboarding exempt from the chat cap: Tasks 7 and 8 (no model call, no `AgentTask`). Item 8 deletion and export: Task 4.
- 7.7 categories and `source`: Task 1. Noticed write path: Task 1. `memory.remember`: Task 3. L2 notes: Task 4. Consolidation modes, banned-phrase guard, never edits "You said", own budget counter, does nothing when off or unavailable: Task 5.
- Names used across tasks: `record_noticed`, `remember_stated`, `prompt_facts`, `upsert_note`, `queue_consolidations`, `MemoryRecorder`, `createFact`, `correctFact`, `groupMemory`, `factFor`, `shouldAutoStart`, `useOnboarding` are each defined in one task and consumed only after it.
