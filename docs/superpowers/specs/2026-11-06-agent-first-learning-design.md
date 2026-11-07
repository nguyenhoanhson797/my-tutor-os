# Agent-first learning: agent home, two-view lessons, outline-first personal courses

Date: 2026-11-06. Status: draft, awaiting owner approval. Scope: `application/web` and
`application/deeptutor/platform`.

Decisions marked **(owner)** were made by the owner in the brainstorm. Decisions marked
**(proposed)** are the designer's calls, stated to the owner and open to correction.

## 1. Intent

The owner wants MyTutorOS to feel agent-first. The first thing a signed-in learner sees
is a conversation with their learning agent. The agent knows who they are, and it can
plan, build and reshape courses around them. Example: "I want to learn Python, but I
already write TypeScript."

Three experiences carry this:

1. **Agent home.** A chat space that is also a dashboard while it is empty.
2. **Two views of every lesson.** The normal lesson page, and the same lesson taught
   inside the chat like a live tutor, over the same content and progress.
3. **Personal courses, outline first.** On request, the agent proposes a visual plan
   (counts, lesson recipe, outline). After the learner approves it, the agent builds a
   new course or path, or tailors an existing course. The learner can see and undo what
   changed.

Why: the review found the product shows its plumbing more than it delivers learning.
Several pages each answer part of "what do I do now", and nothing adapts to the
learner. The owner's bet is that an agent which knows the learner and shapes the
material to them is the 10x difference.

## 2. Goals

1. A signed-in learner lands on the agent home (`/learn/today`). On the first visit, the
   agent runs an onboarding conversation. Later, the empty home shows useful cards and
   suggested prompts.
2. Every lesson opens in either view, and switching keeps the place, answers and
   progress.
3. A learner can ask for a new course or path, or for a tailored version of a course.
   They always see and approve a visual plan first. The agent then builds it without
   further approval, and every change can be undone.
4. Personalization covers explanations, the path (skip, add, reorder), exercises and
   quizzes **(owner)**.
5. Everything that does not need the model keeps working when the model is unavailable.
6. The agent remembers the learner across sessions. It knows what they said, notices how
   they learn and where they struggle, recalls past conversations, and knows which
   concepts they have mastered. The learner can see, edit and delete all of it.

## 3. Non-goals

- Running learner code. There is no code sandbox (the native Windows sandbox is best
  effort, and content execution stays disabled). "Try it" steps use existing block
  types (see 6.6).
- Publishing agent-built courses to the marketplace or sharing them. They stay private
  in this release.
- Voice or video tutoring.
- Changes to the creator studio, except the per-course "allow tailoring" setting.
- Commerce, organization rosters or reporting changes.

## 4. Anti-goals (a failure even if it technically works)

Every item here is something the system enforces in code, not something it hopes the
model gets right.

- The UI states a change, build or analysis that has no stored record. The "What
  changed" panel, build progress and plan status come from server records, never from
  model text.
- An answer key reaches a chat context. Keys, generated ones included, are never
  loaded into tutor or home chat tasks.
- A tailoring change resets or deletes the learner's progress or attempts.
- A disabled message box or dead control is shown when the model is offline. Offline
  surfaces are replaced, not greyed out (`web/AGENTS.md` rule 8).
- An empty home with no way forward. The cards must always offer a next step.
- Creator content copied into a learner's space, or a creator's release modified.
- A generated quiz that fails its schema, or has no answer key or per-option reasons,
  reaching a learner.

### Accepted trade-off: AI content can be wrong (owner)

Anything the model writes can sometimes be wrong: chat replies, generated lessons,
tailored explanations and quiz answer keys. Every learner using AI accepts this. The
design does not promise correctness. It gives the learner recourse instead:

- they see what changed and why;
- they can undo any single change or restore the creator's original;
- they can mark a personal quiz with "This answer looks wrong", which takes it out of
  their score;
- the creator's own content is never touched.
## 5. Constraints

- **Product rules being changed.** The charter's principle 1 ("content before
  conversation") and decision D5 ("the agent is on-demand"; `.domain-ui-plan/08-decisions.md`)
  are superseded for the learner home only. Lessons still render without the model, and
  every deterministic path stays deterministic. The charter and D5 get an amendment
  note that points here.
- **Web rules** (`application/web/AGENTS.md`):
  - one import surface (`@/shared/ui`);
  - tokens only, with no raw hex and no `dark:`;
  - copy through `t()` in all seven locales;
  - the rail compiled from `GET /api/v1/ui/context`;
  - real data only;
  - accessible names and visible focus;
  - shells own scrolling.
- **The agent is off by default.** `AgentPolicy.enabled` reads `PLATFORM_AGENT_ENABLED`,
  and `require_available` raises `provider_unavailable`.
- **Current agent budgets are too small for building.**
  - Per task: `AgentPolicy` caps `max_total_tokens` at 10000 and `max_cost_usd` at 0.10.
    `TASK_BUDGETS` allows up to 60000 tokens per tool task.
  - Per day: `daily_tasks` is 20 per user.
  - Building a 14-lesson path needs its own budget class (see 7.5).
- **Learner tasks are read-only and never see answer keys.** `LEARNER_TASK_TYPES` covers
  `learner_chat` and `recommend`, whose allowlist is only `outline.read` and
  `lesson.read`. The new build and tailor task types must write only to the learner's
  own space. Their generated keys must never enter a learner chat context.
- **Agent writes go through course ops.** `courses/ops.py` (`apply_ops`) and the
  proposal recorder (`agent/proposals.py`) validate every operation against the course
  schema.
- **Course creation is limited to owners, admins and creators**
  (`courses/service.py:213`). In a personal space the learner is the owner. In an
  organization, a learner is not (see 7.6, item 5).
- **Progress, attempts and notes are keyed by enrollment, release and block**
  (`learning/models.py`). An enrollment is pinned to one release.
  `learning/service.py:607` (`upgrade_preview`/`upgrade`) moves a learner between
  releases with a block mapping.
- **Grading is deterministic.** `learning/grading.py` (`grade_response`) supports
  `quiz.single_choice`, `quiz.multiple_choice`, `quiz.true_false` and `quiz.fill_blank`.
  Block schemas live in `content/registry.py`: text, heading, callout, divider, quote,
  image, file, video, code, diagram, the four quiz types, flashcards and reflection.
- **The learner profile lives in memory.** `memory/` stores `MemoryFact` rows (category,
  text, provenance, `user_confirmed`) behind the personalization switch
  (`MemoryPreference.personalization`). Facts can be created, corrected, deleted and
  exported.
- **Upstream memory and retrieval are file-based.**
  - DeepTutor's memory (`deeptutor/services/memory/`) has three levels: an L1 activity
    log, L2 per-area summaries, and four L3 documents. It is stored as per-user files.
    An AI consolidator (update, audit, deduplicate, merge, banned-phrase guard) builds
    it, and chat writes only explicit preferences (`write_memory`).
  - Its retrieval (`deeptutor/services/rag/`: LlamaIndex, FAISS, BM25, and LightRAG
    entity graphs) is per knowledge base, file-based and admin-configured.
  - None of this sits inside platform account separation, export or deletion.
- **No vectors or graph in the platform yet.** Platform search is a substring match on
  titles (`platform/search/service.py`). Production PostgreSQL is
  `postgres:16.6-bookworm` without `pgvector` (`deploy/compose.prod.yaml:214`).
  Mastery evidence is per lesson (`mastery/models.py`), with no concepts.
- **Memory writes need confirmation today.** `create_memory` refuses anything without
  `user_confirmed`. Automatically saved "noticed" facts need a separate write path.
- **Workspace rules.** The working tree is shared with another workstream. No commits
  unless the owner asks. Evidence goes in `.ui-audit-redesign/`.

## 6. Design: what the learner experiences

### 6.1 Agent home (`/learn/today`)

- **First visit (owner):** the onboarding conversation (6.2) instead of the cards.
- **Daily home chats (proposed):**
  - Home starts a fresh chat each day, or whenever the learner presses "New chat".
  - Earlier home chats are listed in a history panel.
  - The agent still has the learner's profile and progress in every new chat.
  - Reason: the cards only show while the chat is empty, so home has to be empty
    regularly.
- **Empty state (owner: interactive cards; proposed: which cards).** These reuse
  `features/learner-home` components where they exist:
  - Continue where you left off: course, lesson and exact block (`ContinueLearningCard`,
    resume block).
  - Today's plan (`TodayPlanList`).
  - Streak and a small progress chart (`StreakCard`).
  - Knowledge snapshot (`KnowledgeSnapshot`).
  - Suggested prompts, built from real data. Examples: "Tailor *Python basics* to my
    TypeScript background", "Plan my week", "Quiz me on yesterday's lesson".
  - Recommended courses (`RecommendationGrid`).
- **After the first message (proposed):** the cards collapse into a single row of quick
  actions above the message box. "New chat" brings the full cards back.
- **AI unavailable (owner):** the same layout, and the cards keep working. The message
  box is replaced, not disabled, by a one-line note ("Your agent is offline. Everything
  below still works.") and a search box over courses and lessons. Suggested prompts
  that need the model are hidden.
- **Navigation (proposed):**
  - The agent home is the Learn mode's landing.
  - Learning Path, Planner and AI Companion stop being separate rail sections. Their
    jobs move into home cards and chat actions, and the Planner and Learning Path pages
    stay reachable from their cards.
  - `/companion` redirects to the agent home.
  - The rail is still compiled from `ui/context`, so the change belongs in the server's
    mode and section definition, not a client list.

### 6.2 Onboarding (owner: required; proposed: shape)

- **A short chat on the first visit.** It asks about:
  - background (for example "I write TypeScript daily");
  - what they want to learn and why;
  - time per day and days per week;
  - how they like to learn (reading, examples, practice-first);
  - how much the tutor should lead (6.4).
- **Answers become confirmed memory facts.** The agent shows each fact as a short
  confirmation card ("Got it: 30 min a day, 4 days a week. ✓ / Edit"). Only confirmed
  facts are stored, which matches `create_memory`'s `user_confirmed` rule.
- **The profile is visible and editable** on the "What your agent knows" page (6.9). It
  uses the existing memory correct, delete and export endpoints.
- **Onboarding is skippable.** Skipping lands on the normal empty home with a "Tell me
  about yourself" prompt card.
- **Offline:** onboarding runs as a short form with the same questions and the same
  facts. Reason: no learner should be stuck at the first screen.

### 6.3 Two views of a lesson

- **The foundation exists.** `features/tutor/LessonExperience.tsx` already switches
  `lesson` and `tutor` modes over one `LessonSessionProvider`, keeping answers and the
  URL in step.
- **Default view (owner: the lesson page; proposed: remember the choice).** The lesson
  page is the default. The last view the learner chose is remembered per learner.
- **The chat view teaches the lesson's own blocks as chat messages:**
  - text, code, images and diagrams appear as messages;
  - quizzes, flashcards and reflections are interactive cards answered in the thread.
  - Answers go through the same attempt endpoints, so progress, attempts and mastery
    are shared with the lesson page.
- **Switching views lands on the same block** (the hash or resume block, as today).
- **One persistent thread per lesson (owner).** The agent can read lesson threads when
  it plans from the home.
- **Confirmed 2026-11-07 (owner):** the lesson page is the default view, the learner's
  last choice is remembered, and the thread is derived from the learner, enrollment and
  lesson, never chosen by the client. Details are in
  `2026-11-07-chat-lesson-view-design.md`.

### 6.4 Tutor lead level (owner)

This is a learner setting with three levels:

| Level | Behavior |
|---|---|
| Lead every section | The tutor presents each part, asks a check question, and adapts when the learner struggles |
| Kick off each lesson | The tutor opens the lesson (goal, what's ahead), then the learner moves with chips: "Next", "Explain differently", "Show an example" |
| Only when I ask | Content steps forward with chips. The tutor speaks only when asked |

- **Starting level (proposed):** onboarding sets it.
- **Changing it (proposed):** a quick switch in the lesson's chat header.
- **Offline:** every level falls back to step-by-step chips with no model calls.

### 6.5 Outline first: the plan card (owner)

The agent never builds or tailors before the learner approves a visual plan.

- **Layout (proposed: a mix of the three mockups, shown in the visual companion):**
  - **Header:** the plan title, "tailored from your profile", and the pace taken from
    the profile.
  - **Recipe strip:** the lesson pattern as a flow. Example: Concept → TS ↔ Python →
    Try it → Quiz → Recap, with rough minutes per step.
  - **Counts:** courses, lessons, quizzes, total time, and weeks at the learner's pace.
  - **Map:** one column per course. Each lesson row shows its recipe as coloured dots,
    skipped lessons are struck through with a reason, and new lessons carry a NEW tag.
  - **Schedule switch:** turns the map into a week-by-week view built from the
    learner's habits, with a finish date.
  - **Phone layout:** the map columns collapse into a folded list.
- **Actions:**
  - **Approve and build.**
  - **Edit outline:** rename, remove, reorder or add a lesson, and change the recipe.
    This is direct editing on the card with no model call.
  - **Quick-change chips** such as "Fewer quizzes", "Shorter lessons" or "Add a
    project." Each chip is a chat message, and the agent answers with a revised plan
    card.
- **Tailoring an existing course uses the same card as a comparison** against the
  creator's original. Skipped, added and rewritten items are marked, and quiz rewrites
  are counted.
- **Nothing is written before approval.** The plan is a stored object (7.3), so an
  approved plan is exactly what gets built.

### 6.6 What "Try it" means in this release (proposed)

There is no code runner, so a "Try it" step is built from existing types:

- a `code` block showing the starter or contrast code;
- a `quiz.fill_blank` or `quiz.single_choice` question about it, for example "what does
  this print?";
- or a `reflection` block.

The plan card labels these steps honestly ("Try it: predict the output"), not as code
execution.

### 6.7 Building and tailoring after approval (owner: agent applies, shows changes, undo)

- **A new course or path:**
  - The agent builds one or more private courses owned by the learner.
  - If the plan has more than one course, it also builds a private learning path.
  - The learner is enrolled automatically.
  - The build runs in the background, and the chat shows live progress ("Building
    lesson 4 of 14"). Finished lessons can be previewed during the build. Learning
    with tracked progress starts when the build is published (7.6, item 4).
  - The learner can open their own course in the builder like a creator.
- **Tailoring a creator's course:** the agent writes a personal change layer onto the
  learner's enrollment (7.2).
- **A "What changed" panel** lists every change in plain words, for example "Skipped
  *Variables & loops*: you know this from TypeScript." It appears on the course
  overview and in the lesson header when the lesson has changes. Each change has
  **Undo**, and the course has **Restore original**.
- **Triggers (owner: only on request):**
  - The agent tailors only when asked.
  - On enrollment it may offer once ("You know TypeScript. Want me to adapt this
    course?"). Accepting the offer counts as asking **(proposed)**.
- **Creators can turn tailoring off per course** **(proposed)**. It is on by default.
  When it is off, the course offers no tailoring, and the agent says so plainly if
  asked.
- **When the creator publishes an update (proposed):** the learner stays on their
  current release with their layer. A notice offers "Update and re-apply my changes".
  Changes that no longer apply are listed as dropped.

### 6.8 Generated quizzes

- **Every generated quiz is a normal quiz block with its answer key.** It must pass the
  `content/registry.py` schema for its type before it is stored.
- **Every generated quiz explains every option (owner).** Each quiz carries:
  - the question and the options;
  - the correct answer;
  - a short "why" for each option, saying why the right one is right and why each
    wrong one is wrong.

  Writing the reason per option is the quality check, so there is no second AI call.
  - **Format change:** options gain an optional `explanation` field in
    `content/registry.py`. Creators can use it too.
  - **Kept hidden until answered:** per-option explanations are protected like
    `answer` and `explanation` today (`courses/service.py:407`,
    `content/registry.py:283`).
  - **After the learner answers,** feedback shows the "why" for the option they
    picked and for the correct one (`learning/service.py:337`, `:385`).
  - **A generated quiz that fails the schema** is regenerated once, then dropped.
    When tailoring, the creator's original stays. In a new course, the lesson ships
    without that quiz, and the build summary says so.
- **Safety net (proposed): "This answer looks wrong".** Personal quizzes carry this
  button. One tap removes that quiz from the learner's score and mastery, and the
  agent offers to rewrite it.
- **Grading uses `grade_response` unchanged.** Keys for personal quizzes live in a
  server-only key store owned by the personal layer, because `ReleaseAnswer` is
  per-release and append-only (7.6, item 2).
- **Attempts and mastery evidence record their source:** original or personal. Mastery
  views can then say so, and a personal quiz never pretends to be the creator's.
- **The chat tutor and learner agent never receive answer keys**, generated ones
  included. Key-bearing data only ever flows through the build and tailor tasks.

### 6.9 Learner memory: what the learner experiences

- **"What your agent knows" page** under the account. It replaces the plain profile
  page from 6.2 and has four groups:
  - **About you:** background and goals.
  - **How you like to learn:** pace, style, tutor lead level.
  - **What you know:** a concept map with mastery, explained below.
  - **Lately:** recent focus and open questions.
- **Every item is labeled.**
  - **"You said"** marks facts the learner stated: onboarding answers, or a preference
    stated in chat.
  - **"Noticed"** marks facts the agent saved on its own. Each one shows its evidence,
    for example "from 3 missed quizzes on decorators" or "from your chat on 12 Nov".
- **Noticed facts are saved automatically (owner).** No confirmation interrupts
  learning. Every item can be edited or deleted, and editing a noticed item turns it
  into "You said".
- **The concept map** shows the concepts in the learner's courses, colored by mastery:
  not seen, learning, or strong, with "no graded evidence yet" where that applies. It
  also shows which concepts lead to which. The home's knowledge snapshot card is a
  small view of the same data.
- **Recall in chat.** The agent can bring up past conversations ("Last month you asked
  about async; this is the same idea") and quote the course material it is teaching
  from.
- **The personalization switch stays the master control** (`MemoryPreference`). When
  it is off:
  - nothing new is noticed or stored;
  - no memory is sent to the model;
  - the page shows what is stored, with "Delete all".
- **Offline:** the page, the concept map and the edit and delete actions all work
  without the model.
## 7. Design: how it is built

### 7.1 Approaches considered

| Approach | Trade-off | Verdict |
|---|---|---|
| Hybrid: agent-built courses are real private courses owned by the learner, and tailoring a creator's course is a personal change layer on the enrollment | Each case gets the simplest correct behavior; per-change undo, restore and re-apply after a creator update stay simple; no creator content is copied. Two mechanisms to build, and renderers must handle "release plus layer" | **Chosen (owner)** |
| Everything as a private course: tailoring copies the creator's course into the learner's space | One mechanism and the renderer is unchanged. But per-change undo needs release diffs, creator updates cannot merge, each tailoring republishes and migrates progress, and copying conflicts with sharing and license rules | Rejected |
| Live adaptation at display time, nothing stored | No new storage, but quizzes need stored keys, undo has nothing to act on, and every view costs model calls | Rejected |
| Agent-built courses as layers on an empty base | Awkward, and gains nothing over real private courses | Rejected |

Memory approaches:

| Approach | Trade-off | Verdict |
|---|---|---|
| Hybrid memory in PostgreSQL: structured memory (DeepTutor's three levels on platform tables), retrieval with `pgvector` plus full-text, and a concept graph in tables queried with recursive SQL | One store, so account separation, export, backup and deletion cover everything. Costs a deploy image change, an embedding setting and a consolidation job | **Chosen (owner)** |
| Reuse DeepTutor's file memory, FAISS and LightRAG per learner | Most code reuse, but it is file-based and single-process, outside account separation and deletion; LightRAG makes an AI call per write and builds a document graph, not a learning model | Rejected |
| Separate vector and graph databases (for example Qdrant and Neo4j) | Strong at scale, but two more services to run, secure, back up and delete from; overkill for one learner's memory | Rejected |
| Confirmed facts only, no noticing or retrieval | Simplest, but the agent never learns after onboarding | Rejected (owner chose auto-saved noticed facts) |

### 7.2 The personal layer

- **A new table owned by the learning module, one active layer per enrollment.** It
  holds an ordered list of changes against the pinned release. Each change has an id, a
  kind, a target (lesson or block id), a payload, a plain-language reason, and status
  `active` or `undone`.
- **Change kinds:**
  - skip a lesson or block;
  - insert a lesson (after X) or a block (after Y);
  - replace a block's content;
  - replace a quiz;
  - reorder lessons.
- **Inserted and replacing blocks get new UUIDs.** Attempts, notes and progress then key
  cleanly by block id under the same enrollment and release.
- **Read path:** the learner lesson and outline reads return the release with active
  changes applied. Both lesson views and the course overview use that merged read. The
  creator's release rows never change.
- **Completion:**
  - skipped required blocks and lessons don't count against completion;
  - inserted required blocks do count;
  - a replaced quiz counts in place of the original.
- **Undo** marks a change undone. Progress on blocks the change introduced is kept but
  no longer counts toward completion. Nothing is deleted, so a redo restores it.
- **Restore original** marks every change undone.
- **Re-apply after a creator update** maps each change's target through the existing
  upgrade mapping. Changes whose targets disappeared are reported as dropped.

### 7.3 Plans

- **A plan is a stored object owned by the learner.** It records:
  - its kind (new course, new path, or tailoring of enrollment X);
  - the recipe;
  - the outline (courses → lessons → recipe steps, with skip and new markers);
  - the estimated time;
  - a status: `proposed`, `approved`, `building`, `built`, `failed` or `superseded`.
- **Revisions and approval:**
  - Edits on the card and chip requests create a new plan revision.
  - Approval pins one revision.
  - The build reads only the approved revision.
- **A new task type, `plan_course`, generates plans.** It reads the profile, the
  learner's progress and (for tailoring) the course outline. It writes nothing but the
  plan.

### 7.4 Build and tailor tasks

- **`build_course`** runs in the learner's own space. It creates a private course,
  fills it lesson by lesson with existing course ops (`apply_ops`), publishes a private
  release, enrolls the learner and, for paths, creates a private `LearningPath`.
  - One background job per lesson, so progress is visible, failures are local, and
    lesson 1 is usable early.
  - A failed lesson is retried once, then marked "could not build" with a "Try again"
    action.
- **`tailor_course`** writes personal-layer changes for one enrollment, from the
  approved plan.
- **Shared rules for both tasks:**
  - Their tool allowlists are separate from `builder_chat`.
  - Like other platform tasks, they bind actor and target server-side.
  - Their output never flows into `learner_chat` context.

### 7.5 Budgets

- **A per-learner "build budget" separate from chat tasks.** The values are left to the
  builder, with a cost estimate shown on the plan card when a plan is near the limit.
- **Running out of budget mid-build** stops cleanly. Lessons already built stay, and
  the chat says what is left.
- **Chat and tutor tasks keep the current `AgentPolicy` limits**, raised only as the
  owner decides.

### 7.6 Settled after the builder review (designer's calls unless marked)

1. **Separate counters for chat and building.** Today every agent task counts against
   one daily cap of 20 tasks per user (`agent/tasks.py:365-376`), plus a daily token
   cap and a daily USD cap when prices are set. The chat counter and the build counter
   are separate and set from configuration.
   - **Chat default (owner):** today's limit of about 20 per learner per day.
   - **Onboarding turns don't count** against the chat limit. Otherwise a new
     learner could spend a third of day one's allowance just introducing themselves.
   - **Build default:** left to the builder (section 9).
2. **Personal quiz keys** live in a server-only key store owned by the personal layer.
   The grading lookup reads it for personal blocks and `ReleaseAnswer` for the
   creator's blocks. Quality comes from per-option explanations and the learner's
   "This answer looks wrong" button (6.8).
3. **Chat task types:**
   - **New `home_chat` type for the home:**
     - context: memory per 7.7 (when personalization is on), the planner profile and
       goals, an enrollment summary, and the conversation history;
     - tools: `outline.read`, `lesson.read`, `lesson_thread.read`, `plan.propose`,
       `memory.search`, `content.search`, `concepts.read`, `memory.remember`.
       It can start a plan but never a build. A build starts only from Approve on the
       card.
   - **The lesson chat extends `learner_chat`** with memory context (7.7), the memory and
     concept tools, and conversation history.
   - **The web sends a `conversation_id`** for both, so threads have history.
   - Neither type ever receives answer keys.
4. **Building and publishing:**
   - The build fills the learner's own draft and publishes once, after every lesson
     passes `validate_course`.
   - During the build, the learner can preview finished lessons through the existing
     draft preview. They are the course owner, so `preview_draft` allows it.
   - Progress starts at publish.
   - This avoids one release and one upgrade per lesson.
5. **Who may build and tailor:**
   - Builds always go into the learner's personal space, where they are the owner,
     even when an organization workspace is active.
   - Building requires a verified email. It spends model budget, so unverified
     signups can't burn it.
   - Tailoring needs no edit rights, because it only writes the learner's own layer
     on their own enrollment.
   - It is allowed on any course whose creator has not turned tailoring off.
6. **Per-task limits:**
   - Tool tasks keep `TASK_BUDGETS` (tokens, tool calls, seconds).
   - When prices are configured, they also get a per-task USD ceiling.
   - The legacy 10,000-token `check_usage` limit stays on the legacy tool-free paths
     only.
7. **Two kinds of plan:**
   - The new object is a `CoursePlan`, separate from the planner's `LearningPlan`.
     In the UI the card is called "Course plan"; the planner keeps "Schedule".
   - Onboarding writes pace to both memory facts and the planner's
     `LearningProfile.availability`. That way the planner's schedule and the plan
     card's finish date agree.
8. **Deletion and personal data:**
   - When the account is deleted, agent-built private courses, their releases, private
     paths, course plans and personal layers are deleted with it. So are all memory
     data: L2 notes, L3 facts, retrieval chunks and per-learner mastery. Shared
     concept rows hold no learner data and stay. All of this is the learner's own data.
   - Every new table joins the deletion inventory
     (`tests/platform/operations/test_deletion_inventory.py`) and memory export.
   - Build prompts may use profile facts to adapt the content ("since you know
     TypeScript").
   - Generated course text must not contain the learner's name or other personal
     details.
9. **Creator opt-out timing:**
   - The setting is read live, not from a release, so it stops new tailoring
     immediately.
   - Existing layers stay until the learner next updates to a newer release. Re-apply
     is then skipped, with a plain note.
   - Reason: pulling a learner's tailored course away mid-study would break their
     progress.
### 7.7 Memory system (owner: hybrid, all in PostgreSQL)

Three kinds of memory, one database. All of it is owned by the user, scoped by tenant
and user, covered by memory export, and listed in the deletion inventory.

**1. Structured memory (DeepTutor's three levels, rebuilt on the platform database)**

- **L1, evidence:**
  - Existing records, with no new raw log: attempts, mastery `Evidence`,
    `LearningActivity`, `AgentTask` messages per conversation.
  - New events: plan approvals and undos of tailoring changes.
- **L2, course notes:**
  - A new table holds one short note per learner per enrollment. Example: "In *Python
    for TS*: fast on syntax, misses decorator questions, prefers runnable examples."
  - Each line cites the L1 rows it came from.
- **L3, facts:**
  - `MemoryFact` rows in four categories: `profile`, `preferences`, `scope`, `recent`.
  - Each has a `source` of `user` or `noticed`, plus provenance with evidence ids and
    confidence.
  - Noticed facts use a new server-side write path. `create_memory` keeps requiring
    confirmation for writes made through the API.
- **Consolidation job:**
  - After a study session ends, at most once per day per active learner, a background
    job updates L2 notes and L3 facts from new L1 rows.
  - It ports DeepTutor's consolidator modes (update, audit against evidence,
    deduplicate) and its banned-phrase guard onto platform tables.
  - It never edits or deletes a "You said" fact. A conflict creates a noticed fact that
    says so ("You said beginner, but your quiz results look intermediate").
  - It uses its own small budget counter, separate from chat and build.
  - It does nothing when personalization is off or the model is unavailable.
- **Explicit preferences in chat:** `home_chat` and lesson chat get a `memory.remember`
  tool for preferences the learner states outright, as DeepTutor's `write_memory`
  does. Those are saved as "You said".

**2. Retrieval (RAG)**

- **`pgvector` on the platform PostgreSQL.** This means changing the deploy image to a
  `pgvector` build of the same PostgreSQL major version, and creating the extension in
  a migration.
- **One retrieval table** holds chunks with an embedding and a PostgreSQL full-text
  column. What gets indexed:
  - the learner's own chat messages and L2 notes (episodic memory);
  - learner-visible course content for releases the learner can read, including their
    personal-layer blocks.
- **Never indexed:** answer keys, per-option explanations, or any protected field.
- **Every query is filtered by tenant and user** (or by release access) in SQL, before
  ranking.
- **Search is hybrid.** Vector similarity and full-text rank are combined. When no
  embedding model is configured, or the provider is down, full-text search alone is
  used, so retrieval degrades instead of failing.
- **Embeddings use the existing embedding service** (`deeptutor/services/embedding/`),
  configured by the operator. Indexing runs as background jobs.
- **Tools:** `memory.search` (episodic) and `content.search` (course material) for
  `home_chat`, lesson chat and `plan_course`.

**3. Concept graph**

- **Tables:**
  - **Concepts:** a normalized name and a short description, for example
    "closures (Python)".
  - **Links between concepts:**
    - `prerequisite_of`;
    - `related_to`;
    - `equivalent_in`, a cross-language bridge, for example "TS arrow functions" to
      "Python lambdas".
  - **Concept tags on lessons and blocks.**
- **Concepts and links come from the agent:**
  - `build_course` and `tailor_course` tag what they create;
  - a `tag_concepts` job tags creator releases when a learner first enrolls, once per
    release;
  - new concepts are de-duplicated against existing ones by name and embedding
    similarity.
- **Concepts and links are one shared vocabulary (proposed)**, so "closures" means the
  same thing in every course and cross-language bridges work between creators.
  - Concept rows hold only a name, a description and links, never learner data.
  - Tags are per release.
  - A learner sees a concept only through a tag on content they can read, so a name
    that came from a private course is never shown to anyone without access to it.
- **Learner mastery per concept** is computed from mastery `Evidence` on tagged blocks.
  It is not a separate score, so it always matches the evidence.
- **Queries use recursive SQL:**
  - prerequisites the learner hasn't mastered yet;
  - concepts they already know through an `equivalent_in` link;
  - the next concepts to unlock.
- **`plan_course` uses the graph** to decide what to skip, which bridge lessons to add,
  and in what order. The plan card's "you know this" and NEW markers come from it.
- **Tool:** `concepts.read` (the learner's mastery plus the graph near a topic) for
  `home_chat`, lesson chat and `plan_course`.

**What goes into a chat prompt**

- L3 facts, which are small enough to include every time.
- The L2 note for the current course.
- The learner's mastery near the current lesson's concepts.
- Retrieval results only when the agent calls a search tool. This keeps prompts small
  and costs predictable.
### 7.8 Frontend structure (proposed)

- **`features/agent-home/`:** the home chat, empty-state cards, history, and the offline
  replacement.
- **`features/onboarding/`:** the onboarding flow and fact confirmation cards.
- **Shared `PlanCard`:** used by home and lesson chats, and by the course overview for
  tailoring plans.
- **`features/tutor/`** grows the block-as-message renderer and the lead-level switch.
- **A `WhatChanged` panel** on the course overview and lesson header.
- **All new primitives go through `@/shared/ui`, registered and shown at `/design`.**

## 8. Delivery order (proposed)

Each slice ships on its own and is useful on its own.

1. **Agent home shell:**
   - home chat with daily threads and history;
   - empty-state cards from existing data;
   - collapse to quick actions;
   - offline replacement;
   - rail and `ui/context` changes, with `/companion` redirecting home.
2. **Onboarding and structured memory:**
   - the onboarding conversation and its offline form;
   - L3 categories and the "noticed" write path;
   - the "What your agent knows" page, without the concept map yet;
   - `memory.remember`;
   - the consolidation job (L2 notes and noticed facts).
3. **Chat lesson view:** blocks as messages, inline quiz, flashcard and reflection
   cards, persistent lesson threads, the three lead levels with offline chips, and the
   remembered default view.
4. **Retrieval:** the `pgvector` deploy change, indexing jobs, hybrid search with
   full-text fallback, and the `memory.search` and `content.search` tools.
5. **Concept graph:**
   - concept, link and tag tables;
   - the `tag_concepts` job;
   - mastery per concept;
   - the concept map on the memory page and the knowledge snapshot card;
   - `concepts.read`.
6. **Plan card and `plan_course`:** generation using the graph, card editing, chip
   revisions, approval. No building yet, so the plan alone can be tested with users.
7. **Build:** `build_course`, private course and path, per-lesson jobs, progress in
   chat, auto-enroll, build budget.
8. **Tailoring:**
   - the personal layer, merged reads, and completion rules;
   - "What changed", undo and restore;
   - generated quizzes with per-option explanations and the "looks wrong" button;
   - the creator opt-out setting;
   - re-apply after a creator update.
## 9. Left to the builder

- Exact visual treatment within the design system. The mockups in
  `.superpowers/brainstorm/outline-1793952098/content/outline-preview.html` are
  direction, not specs.
- Table and column shapes for plans and the personal layer, and migration numbering.
- Prompt wording, the build budget values, and job granularity beyond "one job per
  lesson".
- Which existing learner-home components are reused as-is and which are restyled.
- Chunk size, embedding model and dimension, ranking weights for hybrid search, and
  consolidation prompts (start from DeepTutor's `consolidator/prompts`).
- Concept naming rules and the similarity threshold for de-duplicating concepts.

## 10. Success measures

- Time from the first visit to the first lesson started.
- Plan approval rate, and the number of revisions before approval.
- Share of tailoring changes undone. A high rate means the agent guesses badly.
- Use of the lesson view versus the chat view, and of each lead level.
- Agent cost per active learner, and per built course.
