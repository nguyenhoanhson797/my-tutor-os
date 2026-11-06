# Agent Home Shell (Slice 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn `/learn/today` into the agent home. While the home chat is empty it shows
the dashboard cards and suggested prompts. Once a chat starts, the cards collapse into a
quick-action row. Home chats start fresh each day and earlier ones appear in a history
list. When the agent is unavailable, the message box is replaced by a note and a search
box. The Companion, Paths and Planner sections leave the rail, and `/companion` redirects
home.

**Architecture:** A new `home_chat` agent task type runs the existing tool loop with a
learner-safe home context: profile, goals, enrollment summaries, current lessons and
conversation history. Home conversations get a `kind = "home"` column and a list
endpoint. The web reuses the learner-home cards and the existing `useLearnerChat`
polling transport, extended with `taskType` and `conversationId`. The rail stays
server-compiled from `ui/context`.

**Tech Stack:**
- Backend: FastAPI, SQLAlchemy, Alembic and PostgreSQL. Tests run under pytest against a
  real PostgreSQL.
- Web: Next.js 16, React 19, TypeScript and vitest, with `@/shared/ui` (antd and
  `@ant-design/x` wrappers) and `react-i18next`.

**Spec:** `docs/superpowers/specs/2026-11-06-agent-first-learning-design.md`
(sections 6.1, 7.6 item 3, and 8 slice 1).

## Global Constraints

**Web rules** (`application/web/AGENTS.md`):
- Import UI only from `@/shared/ui`.
- No raw hex or rgb values, no `text-[NNpx]`, no `dark:`.
- Never edit `shared/design/generated/**` or generated `contracts/**`.
- No feature-to-feature imports. All new home files live in
  `application/web/features/learner-home/`.
- Shells own scrolling. Add no page-level scroll container.
- The rail renders only `railFromContext()`. Absent modes and sections are absent, not
  disabled.

**Copy:**
- All UI copy goes through `t()`.
- Every new key goes into all seven `locales/{en,zh,de,fr,pl,uk,vi}/app.json`. English
  values are the key text.

**Behavior rules from the spec:**
- **Real data only.** Suggested prompts use real lesson and course titles. Hide anything
  the data lacks.
- **Offline (spec 6.1).** The message box is replaced, not disabled. Show a one-line note
  ("Your agent is offline. Everything below still works.") and a search box over courses
  and lessons. Suggested prompts that need the model are hidden.
- **Answer keys** never enter a chat context. `home_chat` joins `LEARNER_TASK_TYPES`.
- **Daily chat cap stays at 20 tasks per learner per 24 h** (`AgentPolicy.daily_tasks`,
  owner). Do not change it.

**Repository rules:**
- Do not change fetch, draft, autosave, CSRF, enrollment or DnD behavior outside this
  scope.
- The tree is shared with another workstream. Never reset, stash or revert their files.
- Commit only if the owner authorizes commits for this plan. If they do, commit inside
  `application/` first, then the root pointer.
- Screenshot evidence goes in `.ui-audit-redesign/`.

**Commands:**
- Backend (from `C:\Users\LENOVO\Desktop\my-tutor-os\application`):
  `& ..\runtime\Import-PlatformEnvironment.ps1 -TestDatabase; .venv\Scripts\python.exe -m pytest <paths> -q`.
  Never print the database URL.
- Web (from `application\web`):
  `npx vitest run <spec> --maxWorkers=2 --testTimeout=30000`.

## Review Focus

These are the five inputs most likely to bite a real user that no feature test covers by
default. Each one is pinned by a test in the task that owns the code.

1. **A learner with zero enrollments and zero goals** opens the home. Chat still sends,
   because `home_chat` needs no enrollment, and the first-run card shows instead of the
   card grid. Pinned in Tasks 2 and 6.
2. **Agent status fails** (for example HTTP 403 for an unverified email). The home treats
   it as offline and shows the note and search box, never a dead composer. Pinned in
   Task 7.
3. **A home chat last used yesterday in the learner's time zone,** where it is still
   "today" in UTC or the reverse. It must not be resumed, so the home opens empty with
   cards. Pinned in Task 4.
4. **The daily cap is hit mid-chat (HTTP 429).** The learner sees "You have reached the
   tutor limit for now. Try again later." Their typed message stays in the thread, and
   the composer still works after the error. Pinned in Task 6.
5. **An enrollment whose release was withdrawn.** The home context skips it, and
   `GET /agent/tasks/{id}` for an old home task still returns 200. Pinned in Task 2.

---

### Task 1: Home conversations: kind column, list endpoint, history window fix

**Files:**
- Create: `application/platform_migrations/versions/0021_home_conversations.py`
- Modify:
  - `application/deeptutor/platform/agent/models.py:43-57` (`AgentConversation`)
  - `application/deeptutor/platform/agent/conversations.py:39-81`
  - `application/deeptutor/platform/agent/router.py` (new route next to `:154-160`)
  - `application/tests/platform/test_migrations_0020.py` (head assertion, around `:103-111`)
- Test: `application/tests/platform/agent/test_home_conversations.py`

**Interfaces:**
- Produces:
  - `AgentConversation.kind: Mapped[str | None]` (String(20), nullable).
  - `ensure_conversation(session, actor, conversation_id, kind: str | None = None) -> AgentConversation`.
    It creates the row with `kind` when missing. If the row exists with a different
    non-null kind, it raises `PlatformError("validation_error")`. If the row exists with
    `kind is None` and a kind is given, it sets the kind.
  - `conversation_messages(...)` keeps its signature and returns the **last** `limit`
    messages in chronological order.
  - `list_home_conversations(session, actor, limit: int = 20) -> dict` returns
    `{"items": [{"id": str, "created_at": iso, "last_message_at": iso | None, "title": str, "turns": int}]}`.
    - It returns only `kind == "home"` rows for `actor.tenant_id` and `actor.user_id`,
      newest `last_message_at` first, with `created_at` as the fallback sort key.
    - `title` is the first user message in that conversation, cut to 80 characters, or
      `""` when there is none.
    - `turns` counts the `AgentTask` rows in that conversation.
    - `last_message_at` is the newest `AgentTask.created_at` in that conversation, or
      `None` when there is none.
  - `GET /api/v1/agent/home/conversations?limit=` uses `require_actor`. `limit` runs
    from 1 to 50 and defaults to 20.

- [ ] **Step 1: Write the failing tests** in `test_home_conversations.py`. Use the
  `planner_db` fixture, and create `AgentTask` as in `test_learner_chat.py:_setup`.
  - `test_ensure_conversation_sets_home_kind` creates conversation `c` with
    `kind="home"`, then asserts the stored row has `kind == "home"`.
  - `test_ensure_conversation_rejects_kind_mismatch` creates `c` as `"home"`, then calls
    again with `kind="builder"` and asserts `PlatformError` with `code == "validation_error"`.
  - `test_conversation_messages_returns_latest_window` inserts 25 succeeded tasks in one
    conversation with messages `"m0"`..`"m24"` and outputs `"r0"`..`"r24"`. It asserts
    `conversation_messages(..., limit=4)` equals
    `[{"role":"user","content":"m23"}, {"role":"assistant","content":"r23"}, {"role":"user","content":"m24"}, {"role":"assistant","content":"r24"}]`.
  - `test_list_home_conversations_scoped_and_ordered` sets up two home conversations for
    the actor (the older one's last message on day 1, the newer one's on day 2), one
    non-home conversation, and one home conversation for `outsider`. It asserts the ids
    come back newer first, that only the actor's home rows appear, and that
    `title == first message[:80]` and `turns == 2` for the newer one.
- [ ] **Step 2: Run the tests and confirm they fail.**
  Run `.venv\Scripts\python.exe -m pytest tests/platform/agent/test_home_conversations.py -q`.
  Expected: FAIL, because `kind` and `list_home_conversations` do not exist.
- [ ] **Step 3: Add the column, the functions and the route.**
  - Add `kind` to `AgentConversation`.
  - In migration `0021_home_conversations`, set `down_revision = "0020_draft_proposals"`.
    Add a guarded `op.add_column` for `kind`, as in 0020's `_columns` pattern, plus
    index `ix_platform_agent_conversations_owner_kind` on
    `(tenant_id, user_id, kind, created_at)`. The downgrade drops both.
  - Fix `conversation_messages` to select the newest rows descending, apply the limit,
    then reverse.
  - Add `list_home_conversations` and the router function `home_conversations`.
- [ ] **Step 4: Update the migration head assertion** in `test_migrations_0020.py` to
  `["0021_home_conversations"]`.
- [ ] **Step 5: Run the tests and confirm they pass.**
  Run `.venv\Scripts\python.exe -m pytest tests/platform/agent tests/platform/test_migrations_0020.py tests/platform/operations/test_deletion_inventory.py -q`.
  Expected: PASS. The integration migration test may skip without `PLATFORM_DATABASE_URL`;
  record it as skipped, not passed.
- [ ] **Step 6: Commit,** if authorized, with the message
  `Add home conversation kind, list endpoint and latest-window history`.

### Task 2: `home_chat` task type

**Files:**
- Modify:
  - `application/deeptutor/platform/agent/policy.py:12-41`
  - `application/deeptutor/platform/agent/loop.py:34-76, 285-310`
  - `application/deeptutor/platform/agent/adapters.py` (new branch in `build`, around
    `:161-355`)
  - `application/deeptutor/platform/agent/tasks.py:324-408, 651-652`
  - `application/tests/platform/agent/test_task_types.py:49-82`
- Test: `application/tests/platform/agent/test_home_chat.py`

**Interfaces:**
- Consumes (from Task 1): `ensure_conversation(..., kind)`, `conversation_messages`.
- Produces:
  - `"home_chat"` is added to the `TaskType` Literal, to `TOOL_TASK_TYPES` and to
    `LEARNER_TASK_TYPES`.
  - `PLATFORM_TOOL_ALLOWLIST["home_chat"] = frozenset({"outline.read", "lesson.read"})`.
  - `COURSE_ACTION_BY_TASK_TYPE["home_chat"] = "course.read"`.
  - `TASK_BUDGETS["home_chat"] = (40, 180, 60000)`.
  - `authorize_task_scope` allows `home_chat` with no course and no enrollment. With an
    `enrollment_id`, it calls `authorize_learning`.
  - `_home_context(session, actor, inputs) -> dict` in `adapters.py`, with keys
    `profile`, `goals`, `enrollments`, `lessons`, `history`, `message`:
    - **`profile`:** the `LearningProfile.preferences` dict, read directly. Never call
      `planner.service.profile`, because it writes.
    - **`goals`:** at most 10 items `{title, target_date}`.
    - **`enrollments`:** at most 10 items
      `{enrollment_id, course_id, course_title, percent, current_lesson_id, current_lesson_title}`.
      Enrollments whose release is unreadable are skipped, using the
      `_recommendation_context` pattern (`adapters.py:101-157`).
    - **`lessons`:** the current lesson of each listed enrollment, serialized with the
      same learner-safe lesson view `_learner_context` uses (`adapters.py:85-98`). It
      never includes `answer` or `explanation`.
    - **`history`:** `conversation_messages(..., limit=10)`, each message cut to 1000
      characters.
    - **`message`:** from the inputs.
  - `HOME_CONTEXT_MAX_CHARS = 11000`. When `json.dumps(context)` is longer, drop
    `lessons` from the end first, then the oldest `history` items, until it fits.
  - `build()` for `home_chat` requires `message` and `conversation_id`, and forbids
    `course_id`. Each violation raises `PlatformError("validation_error")`.
  - `start_task` calls `ensure_conversation(..., kind="home")` for `home_chat`.
  - `_run_tool_task` emits the `content` event for `home_chat` as it does for
    `learner_chat`.

- [ ] **Step 1: Update the pinned sets** in `test_task_types.py`:
  - `EXPECTED_ALLOWLISTS["home_chat"] = {"outline.read", "lesson.read"}`.
  - `test_write_and_learner_sets_are_pinned` expects
    `LEARNER_TASK_TYPES == {"learner_chat", "recommend", "home_chat"}`.
- [ ] **Step 2: Write the failing tests** in `test_home_chat.py`. Use `planner_db` and
  the `_Gateway` fake copied from `test_learner_chat.py:21-29`.
  - **`test_home_chat_starts_without_enrollment`:** `start_task(session, actor, "home_chat", {"message": "hi", "conversation_id": str(cid)}, key, gw)`
    returns `state` `"queued"` (or the module's initial state), and the conversation
    row has `kind == "home"`.
  - **`test_home_chat_requires_conversation_id`:** without `conversation_id`, it raises
    `PlatformError` with `code == "validation_error"`.
  - **`test_home_chat_rejects_course_id`:** with `course_id`, it raises
    `validation_error`.
  - **`test_home_context_contents`:** with one enrollment, one goal and one prior
    succeeded home turn, `_home_context` returns:
    - `enrollments[0]["current_lesson_title"] == lesson.title`;
    - `goals[0]["title"]` matching the goal;
    - `history == [{"role": "user", ...}, {"role": "assistant", ...}]`;
    - `lessons[0]` containing no `"answer"` or `"explanation"` key at any depth.
  - **`test_home_context_skips_withdrawn_release`** (Review Focus 5): withdraw the
    enrollment's release, then assert that `enrollments == []` and that
    the service call behind `GET /agent/tasks/{id}` (`router.py:92-94`) for an earlier
    home task does not raise.
  - **`test_home_context_fits_cap`:** with 10 enrollments whose lessons are 3000
    characters each, assert `len(json.dumps(context)) <= HOME_CONTEXT_MAX_CHARS` and
    that `context["message"]` is intact.
  - **`test_home_chat_emits_content_event`:** mirror `test_learner_chat.py:72-107` with
    `task_type="home_chat"`, and assert one `content` event with the reply text.
  - **`test_authorize_scope_allows_home_without_enrollment`:** assert
    `authorize_task_scope` returns without raising for
    `{"task_type": "home_chat", "inputs": {"message": "x", "conversation_id": ...}}`.
- [ ] **Step 3: Run the tests and confirm they fail.**
  Run `.venv\Scripts\python.exe -m pytest tests/platform/agent/test_home_chat.py tests/platform/agent/test_task_types.py -q`.
  Expected: FAIL, with `home_chat` not accepted.
- [ ] **Step 4: Implement** the policy, loop, adapter and task changes listed under
  Interfaces.
- [ ] **Step 5: Run the tests and confirm they pass.**
  Run `.venv\Scripts\python.exe -m pytest tests/platform/agent -q`.
  Expected: PASS.
- [ ] **Step 6: Commit,** if authorized, with the message
  `Add the home_chat agent task type with a learner-safe home context`.

### Task 3: UI context: Learn sections without Paths, Planner and Companion

**Files:**
- Modify:
  - `application/deeptutor/platform/ui/catalog.py:10-57`
  - `application/deeptutor/platform/ui/service.py:30-47, 116-129`
  - `application/tests/platform/ui/test_context.py:59-65, 82-100`

**Interfaces:**
- Produces:
  - `LEARN_SECTIONS` keys are `["today", "courses", "progress"]`, with labels and hrefs
    unchanged.
  - `COMPANION_SECTION` is deleted, and `_modes` no longer appends it.
  - `CATALOG_REVISION = 2` is added to `catalog.py` and included in the `_etag` basis,
    so clients holding an old etag get the new rail.

- [ ] **Step 1: Write the failing tests:**
  - Change `test_personal_owner_context` to expect Learn keys
    `["today", "courses", "progress"]`.
  - Replace `test_agent_available_adds_the_companion_slot` with
    `test_agent_available_does_not_add_a_rail_section`. With the `Gateway` fake reporting
    `available=True`, the Learn keys still equal `["today", "courses", "progress"]`.
  - Add `test_etag_changes_with_catalog_revision`: monkeypatch
    `catalog.CATALOG_REVISION` from 2 to 3 and assert the etag differs.
- [ ] **Step 2: Run the tests and confirm they fail.**
  Run `.venv\Scripts\python.exe -m pytest tests/platform/ui -q`.
  Expected: FAIL.
- [ ] **Step 3: Implement** the catalog and service changes.
- [ ] **Step 4: Run the tests and confirm they pass.**
  Run `.venv\Scripts\python.exe -m pytest tests/platform/ui -q`.
  Expected: PASS.
- [ ] **Step 5: Commit,** if authorized, with the message
  `Compile the Learn rail as Today, My Courses and Progress`.

### Task 4: Web data layer: chat hook options, home API, thread helpers

**Files:**
- Modify:
  - `application/web/features/learner-home/useLearnerChat.ts:20-176`
  - `application/web/features/learner-home/api.ts`
  - `application/web/features/learner-home/types.ts`
- Create: `application/web/features/learner-home/homeThreads.ts`
- Test:
  - `application/web/tests/learner-home/home-threads.spec.ts`
  - `application/web/tests/learner-home/use-learner-chat.spec.tsx`

**Interfaces:**
- Consumes (from Tasks 1 and 2): the `GET /agent/home/conversations` shape, and
  `home_chat` with `conversation_id`.
- Produces:
  - `types.ts`:
    - `HomeConversationView { id: string; created_at: string; last_message_at: string | null; title: string; turns: number }`
    - `ConversationView { id: string; course_id: string | null; messages: { role: string; content: string }[] }`
    - `LearnerSearchView { courses: { id: string; title: string }[]; lessons: { lesson_id: string; title: string; module_title: string; course_id: string; course_title: string }[] }`
  - `api.ts` (all uncached):
    - `fetchHomeConversations(): Promise<{ items: HomeConversationView[] }>` calls
      `GET /agent/home/conversations?limit=20`.
    - `fetchConversation(id: string): Promise<ConversationView>` calls
      `GET /agent/conversations/{id}`.
    - `searchLearner(q: string): Promise<LearnerSearchView>` calls
      `GET /search?q={encoded}&limit=8`.
  - `homeThreads.ts`:
    - `pickTodayConversation(items: HomeConversationView[], now: Date, zone?: string): HomeConversationView | null`
      returns the newest item whose `last_message_at ?? created_at` falls on the same
      calendar day as `now` in `zone`, using the existing `time.ts` zone helpers.
    - `toChatMessages(view: ConversationView): ChatMessage[]` maps role `"user"` to
      `"user"` and any other role to `"ai"`, with keys `${view.id}:${index}`.
    - `suggestedPrompts(enrollments: EnrollmentSummaryView[] | null, t: TFunction): string[]`
      returns at most 3 prompts, always starting with `t("What should I study today?")`.
      For the first enrollment with a `current_lesson_title` it adds
      `t("Quiz me on {{lesson}}", {lesson})` and
      `t("Explain {{lesson}} another way", {lesson})`.
    - `newConversationId(): string` returns `crypto.randomUUID()`.
  - `useLearnerChat(context)`: `ChatContext` gains
    `taskType?: "learner_chat" | "home_chat"` (default `"learner_chat"`),
    `conversationId?: string` and `initialMessages?: ChatMessage[]`.
    - When `conversationId` or the `initialMessages` reference changes, `messages`
      resets to `initialMessages ?? []`.
    - `send` posts `task_type: taskType` and includes `conversation_id` when set.
    - The returned API is unchanged.

- [ ] **Step 1: Write the failing tests:**
  - `home-threads.spec.ts`:
    - **`pickTodayConversation` uses the learner zone** (Review Focus 3): with
      `now = 2026-11-06T02:00:00Z`, `zone = "America/Los_Angeles"` and one item at
      `last_message_at = 2026-11-05T20:00:00Z`, it returns that item, because both
      instants fall on 5 Nov in Los Angeles. The same item with `zone = "Asia/Ho_Chi_Minh"`
      returns `null`.
    - **It picks the newest of two items from today.**
    - **`suggestedPrompts`:** with `null`, it returns `["What should I study today?"]`.
      With an enrollment whose current lesson is "Closures", it returns the three
      prompts in order.
    - **`toChatMessages`** maps `"assistant"` to `"ai"`.
  - `use-learner-chat.spec.tsx`:
    - With `{taskType: "home_chat", conversationId: "c1"}`, `send("hi")` posts a body
      equal to `{task_type: "home_chat", inputs: {message: "hi", conversation_id: "c1"}}`.
    - Changing `conversationId` replaces the messages with `initialMessages`.
    - **429 handling** (Review Focus 4): when the POST rejects with status 429, `error`
      is `"You have reached the tutor limit for now. Try again later."`, the user
      message stays in `messages`, and a second `send` posts again.
- [ ] **Step 2: Run the tests and confirm they fail.**
  Run `npx vitest run tests/learner-home/home-threads.spec.ts tests/learner-home/use-learner-chat.spec.tsx --maxWorkers=2 --testTimeout=30000`.
  Expected: FAIL.
- [ ] **Step 3: Implement** the types, fetchers, helpers and hook options. Add the three
  prompt strings to the seven locales.
- [ ] **Step 4: Run the tests and confirm they pass,** using the same command.
  Expected: PASS. Also run `npm run typecheck` and expect exit 0.
- [ ] **Step 5: Commit,** if authorized, with the message
  `Add home chat data layer: threads, conversation reads and chat hook options`.

### Task 5: Extract the dashboard data hook and the card grid

**Files:**
- Create:
  - `application/web/features/learner-home/useHomeDashboard.ts`
  - `application/web/features/learner-home/HomeCards.tsx`
- Modify: `application/web/features/learner-home/LearnerHomePage.tsx` (deleted in
  Task 6)
- Test: `application/web/tests/learner-home/home-cards.spec.tsx`, which takes over the
  card assertions of `home.spec.tsx`

**Interfaces:**
- Produces:
  - `useHomeDashboard(): HomeDashboard` holds the effect and state that today live in
    `LearnerHomePage.tsx:53-131`, unchanged in behavior. `HomeDashboard` has:
    - `streak`, `plan`, `enrollments`, `mastery`, `goals`, `recommendations` as
      `PanelState<...>`;
    - `courses`, `lessonIndex`, `suggestedRows`, `ratings`;
    - `agentAvailable: boolean | null`;
    - `zone?: string`;
    - `firstRun: boolean`;
    - `refresh(): void`, which bumps `planVersion`.
  - `HomeCards({ dashboard }: { dashboard: HomeDashboard })` renders either the first-run
    card (`LearnerHomePage.tsx:149-177`) or the grid (`TodayPlanList`,
    `ContinueLearningCard`, `StreakCard`, `KnowledgeSnapshot`, `RecommendationGrid`),
    without `Greeting` or `AgentPanel`.

- [ ] **Step 1: Move the card-level tests** from `home.spec.tsx` into
  `home-cards.spec.tsx`. Render `HomeCards` with a dashboard built by calling
  `useHomeDashboard` through a small test harness component, with the same
  `platformFetch` mocks. Keep every existing card assertion and add:
  - **First-run** (Review Focus 1): with no enrollments, plans or goals, the "Start
    learning" card renders and the grid does not.
- [ ] **Step 2: Run and confirm it fails.**
  Run `npx vitest run tests/learner-home/home-cards.spec.tsx --maxWorkers=2 --testTimeout=30000`.
  Expected: FAIL.
- [ ] **Step 3: Implement** the hook and component by moving the code, and make
  `LearnerHomePage` use them so `home.spec.tsx` keeps passing until Task 6.
- [ ] **Step 4: Run and confirm everything passes.**
  Run `npx vitest run tests/learner-home --maxWorkers=2 --testTimeout=30000`.
  Expected: PASS.
- [ ] **Step 5: Commit,** if authorized, with the message
  `Extract the learner home dashboard hook and card grid`.

### Task 6: Agent home page

**Files:**
- Create in `application/web/features/learner-home/`:
  - `AgentHomePage.tsx`
  - `HomeComposer.tsx`
  - `QuickActions.tsx`
  - `HomeHistory.tsx`
- Modify: `application/web/app/(product)/learn/today/page.tsx`, so that it renders
  `<Suspense fallback={null}><AgentHomePage /></Suspense>`
- Delete:
  - `application/web/features/learner-home/LearnerHomePage.tsx`
  - `application/web/tests/learner-home/home.spec.tsx`, whose remaining greeting
    assertions move to the new spec
- Test: `application/web/tests/learner-home/agent-home.spec.tsx`

**Interfaces:**
- Consumes:
  - from Task 4: `useLearnerChat`, `fetchHomeConversations`, `fetchConversation`,
    `pickTodayConversation`, `toChatMessages`, `suggestedPrompts` and
    `newConversationId`;
  - from Task 5: `useHomeDashboard` and `HomeCards`.
- Produces:
  - **`AgentHomePage()`:**
    - On mount it loads the home conversations. If `pickTodayConversation` returns one,
      it loads it with `fetchConversation` and uses it as the active thread. Otherwise
      the active thread is `newConversationId()` with no messages.
    - It reads `?prompt=` and pre-fills the composer without sending.
  - **Empty state** (no messages): `Greeting`, `HomeComposer`, suggested-prompt chips
    (only when `agentAvailable === true`), and then `HomeCards`.
  - **Active state:** the thread (`Bubble.List` from `@/shared/ui/x`), then
    `QuickActions`, then `HomeComposer`. `HomeCards` is not rendered.
  - **`HomeComposer({ available, busy, draft, onDraftChange, onSend, enrollments })`**,
    where `enrollments: EnrollmentSummaryView[] | null`:
    - `available === true` renders `Sender`.
    - `available === null` renders a `Skeleton`.
    - `available === false` renders `OfflineSearch` (Task 7).
  - **`QuickActions({ continueHref, onNewChat })`** renders these links:
    - "Continue", to `continueHref`, only when one exists. It reuses
      `buildContinueModel`.
    - "Today's plan", to `/learn/planner`.
    - "Learning paths", to `/learn/paths`.
    - "Progress", to `/learn/progress`.
    - "Discover", to `/discover`.
    - A "New chat" button.
  - **`HomeHistory({ open, items, activeId, onOpen, onClose })`** is a `Dialog` listing
    `title` (falling back to `t("Untitled chat")`), the local date and `turns`. Choosing
    an item calls `onOpen(id)`, which loads that conversation as the active thread. A
    "History" button in the page header opens it and is only shown when `items` is not
    empty.
  - **"New chat"** sets a fresh `newConversationId()` and empties the thread, which
    brings the cards back.

- [ ] **Step 1: Write the failing tests** in `agent-home.spec.tsx`. Mock
  `platformFetch`, `usePlatformSession` and `next/navigation` as `home.spec.tsx:18-37`
  does.
  - **Empty home:** with no home conversations, available `true` and one enrollment, the
    composer, the three suggested prompts and the "Your learning today" card render.
  - **Today's thread resumes:** given a conversation whose `last_message_at` is today in
    the profile zone, its messages render, cards are absent, and "New chat" is present.
  - **Yesterday's thread does not resume:** given yesterday's conversation, cards
    render, and "History" lists it.
  - **Sending:** clicking the "What should I study today?" chip posts `home_chat` with
    the active `conversation_id`. After the first message, cards disappear and the
    quick-action row appears.
  - **New chat:** in the active state, clicking "New chat" brings the cards back, and
    the next send uses a different `conversation_id`.
  - **No enrollments** (Review Focus 1): with zero enrollments and goals, the composer
    still renders and sends, and the first-run card shows below it.
  - **Rate limit** (Review Focus 4): when the POST returns 429, the limit message shows,
    the user's text stays in the thread, and the composer is still enabled.
  - **`?prompt=`:** with `prompt=Hello`, the composer value is `"Hello"` and no POST is
    made.
- [ ] **Step 2: Run and confirm they fail.**
  Run `npx vitest run tests/learner-home/agent-home.spec.tsx --maxWorkers=2 --testTimeout=30000`.
  Expected: FAIL.
- [ ] **Step 3: Implement** the components, swap the route, and delete
  `LearnerHomePage.tsx` and `home.spec.tsx`. Add the new copy to the seven locales: "New
  chat", "History", "Untitled chat", "Continue", "Today's plan", "Learning paths",
  "Progress", "Discover", and "Ask your learning agent…".
- [ ] **Step 4: Run and confirm everything passes.**
  Run `npx vitest run tests/learner-home --maxWorkers=2 --testTimeout=30000`, then
  `npm run typecheck` and `npm run i18n:check`.
  Expected: all exit 0.
- [ ] **Step 5: Commit,** if authorized, with the message
  `Make the learner home an agent home with daily chats and history`.

### Task 7: Offline replacement: note and search box

**Files:**
- Create: `application/web/features/learner-home/OfflineSearch.tsx`
- Test: `application/web/tests/learner-home/offline-search.spec.tsx`

**Interfaces:**
- Consumes:
  - from Task 4: `searchLearner`;
  - `enrollmentForCourse(enrollments, courseId)` from `api.ts:166`.
- Produces:
  - `OfflineSearch({ enrollments }: { enrollments: EnrollmentSummaryView[] | null })`
    renders:
    - the note "Your agent is offline. Everything below still works." as an
      `InlineAlert`, info tone;
    - a `SearchField` labeled "Search your courses and lessons".
  - On submit with at least 2 characters, it calls `searchLearner(q)` and lists the
    results:
    - **Courses** link to `/learn/courses/{enrollmentId}` when enrolled, and otherwise
      to `/search?q=` plus the title.
    - **Lessons** link to `/learn/courses/{enrollmentId}/lessons/{lesson_id}`.
    - With no results, it shows `t("No matches in your courses.")` and a link
      `t("Search the catalog")` to `/search?q={q}`.

- [ ] **Step 1: Write the failing tests:**
  - **Status error means offline** (Review Focus 2): in `agent-home.spec.tsx`,
    `/agent/status` rejecting with a 403 renders the offline note, no `Sender`, and no
    suggested prompts.
  - In `offline-search.spec.tsx`:
    - Searching "clo" with an enrolled course lists the lesson link at the exact
      enrollment href.
    - An empty result shows "No matches in your courses." and the catalog link.
    - A one-character query makes no request.
- [ ] **Step 2: Run and confirm they fail.**
  Run `npx vitest run tests/learner-home/offline-search.spec.tsx tests/learner-home/agent-home.spec.tsx --maxWorkers=2 --testTimeout=30000`.
  Expected: FAIL.
- [ ] **Step 3: Implement** `OfflineSearch`, wire it into `HomeComposer`, and add the
  copy to the seven locales.
- [ ] **Step 4: Run and confirm everything passes,** using the same command plus
  `npm run i18n:check`.
  Expected: PASS and exit 0.
- [ ] **Step 5: Commit,** if authorized, with the message
  `Replace the home composer with a note and course search when the agent is offline`.

### Task 8: Retire the Companion surface, update routing, and run the final gate

**Files:**
- Modify:
  - `application/web/next.config.js:165-220`: `/companion`, `/tutor` and `/chat`
    redirect to `/learn/today`, permanent `false`. Next forwards the query, so
    `?prompt=` keeps working.
  - `application/web/features/app-shell/nav.ts:41-46`: `MODE_ROUTES.learn` becomes
    `["/learn/today", "/learn/planner", "/learn/paths"]`.
  - `application/web/tests/ui-context/fixtures.ts`: the Learn sections mirror Task 3,
    and the companion section is removed.
  - `application/web/tests/ui-context/absence.spec.tsx`,
    `application/web/tests/platform/shell.spec.tsx:105`,
    `application/web/tests/product-shell/nav.spec.tsx` and
    `application/web/tests/product-upstream-calls.test.ts:169`: drop the Companion,
    Paths and Planner rail expectations and the `/companion` product path.
- Delete:
  - `application/web/app/(product)/companion/page.tsx`
  - `application/web/features/learner-home/CompanionPage.tsx`
  - `application/web/features/learner-home/AgentPanel.tsx`
  - `application/web/tests/learner-companion/companion.spec.tsx`
  - `application/web/tests/learner-home/agent-panel.spec.tsx`
  - `application/web/features/learner-home/NextAction.tsx`, which is unused
- Test: `application/web/tests/product-shell/nav.spec.tsx`

**Interfaces:**
- Consumes (from Task 3): the new Learn sections.

- [ ] **Step 1: Write the failing tests** in `nav.spec.tsx`:
  - `railFromContext` on the new fixture returns Learn sections
    `["My Courses", "Progress"]`, because the landing slot is the mode row.
  - `activeModeKey("/learn/planner", modes)` is `"learn"`.
- [ ] **Step 2: Run and confirm they fail.**
  Run `npx vitest run tests/product-shell/nav.spec.tsx --maxWorkers=2 --testTimeout=30000`.
  Expected: FAIL.
- [ ] **Step 3: Apply** the redirects, `MODE_ROUTES`, fixture and test updates and the
  deletions. Then search the repository with `rg "/companion|CompanionPage|AgentPanel" application/web --glob '!node_modules'`
  and expect no hits outside `next.config.js`.
- [ ] **Step 4: Run the full web gate.**
  Run `npm run check:fast`.
  Expected: exit 0 (tokens, contracts, architecture, typecheck, node tests, vitest,
  lint, i18n). If `contracts:check` reports drift for the new agent endpoint, run
  `npm run contracts:generate`, then re-run `check:fast`.
- [ ] **Step 5: Run the full backend agent and UI suites.**
  Run `.venv\Scripts\python.exe -m pytest tests/platform/agent tests/platform/ui tests/platform/operations tests/platform/test_migrations_0020.py -q`.
  Expected: PASS. Report skips by name.
- [ ] **Step 6: Capture screenshots** with the `.ui-audit-redesign/` Playwright capture
  scripts on an API-allowed origin (`:3200` or `:3300`), at 1440, 1024 and 390 wide,
  with `nextjs-portal` hidden. Capture these states:
  - empty home;
  - active thread;
  - history open;
  - offline (agent disabled).

  Save them as `.ui-audit-redesign/check/agent-home-<state>-<width>.png` and view each
  one. Expected: no horizontal overflow, the composer visible above the fold at 390, and
  the Learn rail showing only Today, My Courses and Progress.
- [ ] **Step 7: Commit,** if authorized, with the message
  `Retire the Companion surface and compile the new Learn rail`.
