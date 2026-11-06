# MyTutorOS UI Rebuild: Analysis and Design

Date: 2026-11-01. Status: draft for owner review. Supersedes the minimal product UI under `application/web/features/platform` and `application/web/app/(platform)` (rehearsal-8).

## 1. Owner decisions (2026-11-01)

| # | Decision |
|---|---|
| D1 | Restyle DeepTutor's own shell and component library to match the mockups, and add the course features into it. |
| D2 | Turn on real AI (needs an LLM provider key from the owner). |
| D3 | Full public marketplace: anyone can browse published, approved courses. |
| D4 | Match the mockups as closely as possible, panel for panel. |
| D5 | The course builder has two flows: (a) chat with an agent to create and edit the course, (b) drag-and-drop components to build it manually. Both edit the same draft. |
| D6 | Pricing: every course and learning path is Free. Private sharing (grants, email invites, unlisted links) stays. |
| D7 | Everyone can publish their courses and learning paths to the marketplace. No operator approval step. |
| D8 | LLM provider: OpenAI-compatible endpoint `https://api.ai-box.vn/v1`, model `ds/deepseek-flash`. The key is stored outside the repository at `C:\Users\LENOVO\.my-tutor-os-secrets\llm.env` and is never copied into the repository, docs, logs or agent messages. |

## 2. CTO decisions that follow from D1-D5

| # | Decision | Reason |
|---|---|---|
| C1 | Reuse DeepTutor **UI code** (shell, components, design tokens). All product data still flows through the platform API `/api/v1`. Upstream DeepTutor backends (`/api/*`, `/ws/*`) stay blocked at Caddy. | Upstream backends use a different auth model (`dt_token`), single-scope SQLite storage and no tenant isolation. Exposing them would bypass every security control we verified on rehearsal-8. |
| C2 | Upstream feature pages that need upstream backends (partners, co-writer, knowledge bases, memory workbench, space, kanban, MCP, CLI apps, whisper, agents hub) stay hidden in this rebuild. Their components are reused where a mockup panel needs them. Porting any of those features onto the platform API is a later phase. | Same as C1. |
| C3 | Three layouts, one per mockup: **AppShell** (left sidebar, mockup 01) for learning; **MarketShell** (top nav, mockup 03) for Discover and all public pages; **StudioShell** for the builder: the product sidebar stays, and the course chrome is a breadcrumb top bar with undo/redo, Preview and Publish (builder mockup, 2026-11-04). Course/Settings/Preview moved into the overflow menu when the tab strip was dropped. | D4: panel-for-panel fidelity. The mockups use different chrome. |
| C4 | New theme `mytutor` added as a token block beside DeepTutor's `light/dark/snow/glass`. It becomes the default and only product theme. Dark mode is out of scope for this rebuild. | DeepTutor's design system is CSS-variable based; restyling is a token change plus component work, not a rewrite. |
| C5 | Course content stays the platform block list (16 block types after `divider` and `quote`, `deeptutor/platform/content/registry.py`). The builder canvas edits that list directly. BlockNote is used only inside `rich_text` blocks, with markdown round-trip. | Keeps one source of truth, the existing validation, answer-key separation and learner projection. A full BlockNote document model would need a lossy two-way conversion for every block type. |
| C6 | Add `@dnd-kit/core` and `@dnd-kit/sortable` for drag and drop (palette to canvas, block reorder, lesson and module reorder). | No DnD library exists; dnd-kit supports keyboard and touch dragging. |
| C7 | Add a server-side **draft operations** API (`POST /courses/{id}/ops`) with typed ops (add/update/move/remove for module, lesson, block). Both the manual builder and the agent use it. Whole-document PATCH stays for metadata. | Small conflict surface for drag and drop; one validated write path for humans and the agent. |
| C8 | Builder agent uses **stage-then-accept** (analysis option B). The agent's tools write ops into a proposal bound to a base revision. The canvas shows the proposal as a diff overlay. The user accepts all, accepts per change, or discards. Accepting applies the ops through C7. The agent never writes the draft directly. | Prompt injection from course content cannot change a course without a human action. Reuses revision checks. |
| C9 | Agent streaming uses a platform events endpoint `GET /api/v1/agent/tasks/{id}/events?after_seq=` (polling, 750 ms), not the upstream `/ws`. Server-sent events can replace polling later. | C1. |
| C10 | Marketplace prices: every course and path shows **Free**. Paid courses, checkout and payouts are out of scope. The price filter shows Free only. | D6. |
| C11 | Open publishing with guardrails (D7). A verified user submits a listing; it becomes public immediately after automated checks: draft validation passes, every asset is scanner-approved, blocks pass the content registry, and the user has fewer than 5 new listings in 24 hours. Moderation is reactive: anyone signed in can report a listing; an operator can take it down or restore it, and the creator is notified. Mount the existing `admin`, `moderation` and `reporting` routers for this. Operators also curate featured items and collections. | Open publishing needs a fast takedown path and abuse limits, because nothing is reviewed before it goes public. |
| C13 | **Learning paths** are a new publishable item: an ordered list of published courses (any creator's public listings, or the author's own releases) with title, description, cover, topic and level. Visibility private, unlisted or public, like courses. Learners follow a path; following enrolls them in each course when they start it, and the path shows progress across its courses. | D7 names learning paths; the mockups have a Learning Path area. |
| C14 | **Library first (owner, 2026-11-01).** Build the UI from existing libraries, not hand-made primitives: **antd v6** (React 19 support) with `@ant-design/nextjs-registry`, themed through `ConfigProvider` tokens that match the mockups; **Ant Design X** for the agent chat (Bubble list, Sender, Prompts, ThoughtChain for tool calls, Conversations); **@dnd-kit** (core, sortable, utilities) for drag and drop; **BlockNote** for rich text; DeepTutor's existing domain components (markdown and math renderer, Mermaid, mastery widgets, calendar, block renderers) where they already fit. Icons stay `lucide-react`. A hand-built component is allowed only when no library component fits, and the task report must say why. Tailwind stays for layout utilities; antd styles load in a CSS layer below Tailwind utilities so the two do not fight. | Owner instruction. Faster, consistent, accessible components. |
| C12 | Learner-side data the mockups need is built for real, not faked: streaks from an activity log, per-topic mastery from lesson topic tags, recommendations from topics, goals and the agent. Panels render an honest empty state when data is missing. | D4 with no fake numbers. |

## 3. Screen inventory (target)

Public (MarketShell, anonymous allowed):
- P1 Discover home: hero carousel (featured), filter sidebar (topic, level, duration, price, rating), course grid, curated collections, top organizations, create-your-own CTA, Recently added.
- P2 Course detail: cover, title, creator, rating, syllabus outline, objectives, duration, level, reviews, Enroll or Start learning.
- P3 Creator page; P4 Organization page; P5 Collection page; P6 Search results; P7 Learning path detail (courses in order, total duration, Follow).

Auth (restyled): sign in, sign up with Turnstile, check email, verify email, recovery request and confirm, invite accept, Google sign-in button.

Learner (AppShell):
- L1 Home dashboard (mockup 01): greeting and date, Your learning today, Continue learning, Learning streak, Knowledge snapshot, Recommended for you, Learning Agent panel (greeting, personalized recommendation with "Add to today's plan", quick actions, goals, chat input).
- L2 My Courses: enrolled, shared with me, completed, bookmarks.
- L3 Course overview: syllabus with progress, resume.
- L4 Lesson player: block renderer restyled, quiz, flashcards, notes and reflection, lesson progress, AI tutor drawer.
- L5 Learning Path: followed paths with progress across courses, goals, and topic map (DeepTutor `TopicAtlas`, `TopicMapCard`, `ProgressRing` restyled).
- L6 Planner: calendar and agenda (DeepTutor `CalendarPage`, `AgendaView`) bound to platform plans.
- L7 Progress: streak history, per-topic mastery, completions, attempt history.
- L8 AI Companion: full-page chat with the learning agent (DeepTutor chat message components).
- L9 Notifications drawer and page. L10 Account: profile, avatar, privacy, personalization, export, delete. L11 Workspaces and organizations.

Creator (StudioShell):
- S1 Studio: my courses (drafts, published, listing state), Create course (blank, or "Create with AI").
- S2 Builder, tab **Course**: title, description, cover image, topic, level, language, objectives.
- S3 Builder, tab **Builder** (builder mockup, 2026-11-04): product sidebar in place; breadcrumb top bar (Studio > course > module > lesson) with undo/redo, Preview and Publish, and course/settings/preview in the overflow menu; left rail with a Blocks | Outline switch — Block Library (search, Content/Interactive/Media/Advanced tiles, AI Assistant card) or the outline tree (modules, lessons, drag to reorder, add module/lesson); canvas with the lesson hero (title, description, duration, level), block cards rendered as learners see them, a dark floating action bar per block (move, add block, style, duplicate, delete, more), selection handles and drop zones; right inspector with Content (block editor or lesson settings), Style (presentation tone) and Advanced (visibility, completion); AI placeholders are honest ("coming soon") until the agent endpoints exist. Under 1280 px both rails become in-canvas sheets.
- S4 Builder, tab **Settings**: assessment policy, license, visibility (private, unlisted, public), sharing and invites, listing submission and status.
- S5 Builder, tab **Preview**: learner view of the draft (server preview).
- S6 Asset library dialog; S7 Release history and diff; S8 Path studio: list of my paths and a path editor (drag courses into order, notes per step, cover, visibility, publish).

Operator (AppShell, operator role): O1 Reports and takedowns (listings and paths; take down, restore, appeals), O2 Featured and collections curation, O3 Users.

## 4. Component inventory

Reuse from DeepTutor, restyled (path under `application/web`):
- Shell: `components/layout/AppShell.tsx`, `components/sidebar/SidebarShell.tsx`, `components/sidebar/CommandPalette.tsx` (global search), `components/layout/PageChrome.tsx`, `components/layout/FeaturePage.tsx`.
- Primitives: `shared/ui/*` (Button, Dialog, EmptyState, Field, IconButton, InlineAlert, Skeleton, StatusChip, Tooltip), `components/common/Modal.tsx`, `ToastViewport.tsx`, `MotionProvider.tsx`.
- Rendering: `components/common/RichMarkdownRenderer.tsx`, `RichCodeBlock.tsx`, `components/Mermaid.tsx`.
- Learner blocks: `app/(workspace)/learning/books/components/blocks/*` (CalloutBlock, QuizBlock, FlashCardsBlock, FigureBlock, CodeBlock) moved to `shared/blocks/`.
- Mastery: `components/space/learning/ProgressRing.tsx`, `TopicMapCard.tsx`, `TopicAtlas.tsx`, `ModuleOutline.tsx`.
- Planner: `features/calendar/components/*` (Month, TimeGrid, Agenda).
- Chat: `features/chat/messages/ChatMessageList.tsx` parts, `components/common/AssistantResponse.tsx`, `hooks/useSmoothStreamText.ts`, `features/chat/trace/TracePresentation.tsx` row styles.
- Editor: `features/notes/components/NoteEditor.tsx` patterns, `NoteCompanion.tsx` (AI Assist layout), BlockNote 0.56.

Keep from the current product UI (logic only, restyle everything): `features/platform/api.ts`, `contracts.ts`, `blocks/LessonBlocks.tsx` (renderer logic and safety rules), `creator/model.ts`, CourseEditor autosave and conflict handling, identity pages logic, `SessionProvider`, LearnerWorkspace attempts, notes and upgrade flows, invites, proxy policy.

New components:
- Primitives: none hand-built. Use antd per spec C14 (Tabs, Tag and Badge for Popular, New, Bestseller, Free, In progress, Strong, Developing; Progress, Avatar, Dropdown, Drawer, Select, Checkbox.Group, Rate, Input.Search, Carousel, Segmented, Form, Upload, Modal, Empty, Skeleton). Agent chat uses Ant Design X.
- Learner: TodayPlanList and LessonRow, ContinueLearningCard, StreakCard, KnowledgeSnapshot, RecommendationGrid, AgentPanel (Greeting, RecommendationCallout, QuickActions, GoalsCard, AgentChatInput), NotificationBell and NotificationDrawer.
- Market: MarketHeader, HeroCarousel, FilterSidebar, CourseCard, CourseGrid, CuratedList, OrganizationList, CreateCTA, CourseDetailHeader, ReviewList.
- Studio: StudioHeader (back, title, draft state, tabs, Preview, Save, Publish), OutlineTree (sortable), BlockToolbar, BlockCanvas (sortable, drop zones), one inline editor per block type (14), BlockPalette (draggable items), PropertiesPanel (LessonSettings, BlockSettings), ObjectivesEditor, PrerequisitePicker, DifficultySelect, AIAssistCard, AgentChatPanel, ProposalDiffOverlay, ProposalReviewBar, AssetLibraryDialog.

## 5. Backend gap list (from the platform inventory)

Fix before building on it:
- G1 `admin`, `moderation`, `reporting` routers are not mounted (`deeptutor/platform/app.py:119-133`).
- G2 Imported courses cannot be saved: editor always sends `license` (`web/features/platform/creator/CourseEditor.tsx:68`; server rule `courses/service.py:176-179`).
- G3 New `image` and `file_embed` blocks default to `asset_id: ""`, which fails the whole save; empty `video` URL passes validation (`content/registry.py:70-91`).
- G4 `public` grant scope is accepted but has no read-policy branch (`sharing/service.py:41, 116-184`).
- G5 Courses accept `video/webm` but asset upload rejects it (`courses/service.py:220`, `assets/service.py:13-34`).
- G6 Prerequisite references are not checked for existence (`courses/schemas.py:11`).

New data and endpoints:
- Authoring: draft ops endpoint (C7); difficulty on lesson, module, course; topic tags on lessons; course cover asset; visibility (private, unlisted, public); server draft preview; asset list by owner and by course.
- Learner: activity log plus streak endpoint; plans filtered by date ("today"); enrollment summary with current lesson title and last activity; per-topic mastery rollup; goals with status and progress; recommendations endpoint; notifications (model, list, mark read, unread count, producers for invites, approvals and plan reminders); global search endpoint.
- Marketplace: anonymous read path for catalog; listing fields (cover, topic, level, duration, language) and rating average and count; filters and sort; featured flag; collections; organization public profile; Free pricing flag (C10).
- AI: provider wiring (`complete` callable, model selection, policy from env); events table and endpoint (C9); job handler must not hold a DB transaction across the model call (`platform/jobs/dispatcher.py:43-58`); cost cap with real model pricing (`agent/gateway.py:88` builds UsageTracker without a model); rate limit on `/agent/tasks`; tool-enabled agent loop with a per-task scoped tool registry; proposals table; new task types `builder_chat`, `assist_block`, `assist_quiz`, `assist_explain`, `learner_chat`, `recommend`.

## 6. AI design

- Provider: OpenAI-compatible endpoint configured by `PLATFORM_LLM_BASE_URL`, `PLATFORM_LLM_MODEL`, `PLATFORM_LLM_API_KEY` (server-only; https only; existing `platform/agent/provider.py`). `PLATFORM_AGENT_ENABLED=true` turns the policy on. Status endpoint reports available only when all are set and a health probe succeeds.
- Cost control: provider prices are not known yet, so the daily per-user cap is enforced in tokens (`PLATFORM_AGENT_DAILY_TOKENS`, default 400,000) in addition to the USD cap, which applies once prices are configured.
- Runtime: a platform capability runs `run_agentic_loop` (`deeptutor/runtime/agentic/loop.py:178`) with a `ScopedToolRegistry` overlay (`deeptutor/runtime/registry/scoped_registry.py`). Actor and course id are bound from the job row; the model never supplies them. Tool-call cap 40 per task; wall clock 180 s per task with heartbeat; token cap 60,000 per task; daily cost cap per user from `PLATFORM_AGENT_DAILY_USD` (default 1.00).
- Builder tools: `outline.read`, `lesson.read`, `propose.add_module`, `propose.add_lesson`, `propose.add_block`, `propose.update_block`, `propose.move`, `propose.remove`, `quiz.generate`, `ask_user`. Every propose tool validates the op against the draft at the proposal's base revision plus earlier ops in the same proposal. No URL fetch, exec, memory write or file tools.
- Creator answers: builder context includes the creator's own answer keys (the creator owns them). Learner context never does.
- Learner agent: `learner_chat` (lesson-grounded, learner projection only, no answer keys before policy allows), `recommend` (returns a structured recommendation; "Add to today's plan" calls the planner propose and accept flow).
- Untrusted content: course text, uploaded material and learner messages are wrapped as data, never instructions. Proposals require human acceptance (C8).

## 7. Theme tokens (redesign sampling, 2026-11-04)

This section is the reference for the `:root, :root.theme-mytutor` values. Three places must match it: `shared/theme/mytutor-tokens.ts`, the block in `app/globals.css`, and the antd theme. `tests/design-token-parity.test.ts` checks all three, and checks the contrast pairs below. Values come from the approved product mockups (learner dashboard, builder, marketplace, overview set) at 1440 px; where a mockup value failed the contrast rules, the nearest darker step is used and the reason is noted.

Source column: `sampled` (read from the mockups), `brief` (kept from the plan), `derived` (copied from another token by the rule in the region column), `new` (no mockup colour; chosen to meet the contrast rules).

| Token | Value | Source | Region, cluster or rule | Note |
| --- | --- | --- | --- | --- |
| `--background` | `#f6f8fb` | sampled | Dashboard page canvas (redesign mockups, 2026-11-04) | Cool light slate canvas under white cards |
| `--foreground` | `#0f172a` | sampled | Headings and body ink (mockup slate-900) | 16.8:1 on background |
| `--card` | `#ffffff` | sampled | Card fill on dashboard and marketplace | |
| `--card-foreground` | `#0f172a` | derived | Same as --foreground (text on card) | |
| `--popover` | `#ffffff` | derived | Same as --card | |
| `--popover-foreground` | `#0f172a` | derived | Same as --foreground | |
| `--primary` | `#2563eb` | sampled | Primary CTAs, links, active states (blue-600) | 5.17:1 with white label |
| `--primary-foreground` | `#ffffff` | derived | White label on primary | |
| `--ink` | `#1e293b` | sampled | Dark navy CTA buttons (Continue lesson, Add to today's plan) | 14.6:1 with white label |
| `--ink-foreground` | `#ffffff` | derived | White label on ink | |
| `--secondary` | `#f8fafc` | derived | Quiet fill beneath white cards | |
| `--secondary-foreground` | `#0f172a` | derived | Same as --foreground | |
| `--muted` | `#f1f5f9` | sampled | Hover fills, quiet chips, segmented track | |
| `--muted-foreground` | `#475569` | sampled | Secondary text (mockup slate-600) | Darkened from slate-500 to pass 4.5:1 on the page canvas |
| `--accent` | `#eff6ff` | sampled | Active nav pill, selected rows, key-takeaway callout (blue-50) | |
| `--accent-foreground` | `#1d4ed8` | derived | Selected text (blue-700) | 6.2:1 on accent |
| `--destructive` | `#b91c1c` | sampled | Error text and destructive buttons (red-700) | Darkened one step from red-600 to pass 4.5:1 on 10% red tints |
| `--destructive-foreground` | `#ffffff` | derived | White label on destructive | |
| `--border` | `#e2e8f0` | sampled | Card and divider borders (slate-200) | |
| `--input` | `#cbd5e1` | sampled | Input and control borders (slate-300) | |
| `--ring` | `#2563eb` | derived | Focus ring follows primary | |
| `--overlay` | `rgba(15, 23, 42, 0.45)` | derived | Modal scrim over the cool canvas | |
| `--violet` | `#7c3aed` | sampled | AI surfaces, flashcards, New badge (violet-600) | 5.7:1 on card |
| `--violet-foreground` | `#5b21b6` | derived | Violet text on violet surface (violet-700) | 8.2:1 on violet surface |
| `--violet-surface` | `#f5f3ff` | sampled | AI panel and flashcard fills (violet-50) | |
| `--rose` | `#be123c` | sampled | Popular badge text (rose-700) | 5.7:1 on rose surface |
| `--rose-surface` | `#fff1f2` | sampled | Popular badge fill (rose-50) | |
| `--teal` | `#0f766e` | sampled | Recommended badge, teal accents (teal-700) | 5.3:1 on teal surface |
| `--teal-surface` | `#f0fdfa` | sampled | Recommended badge fill (teal-50) | |
| `--accent-teal` | `#0f766e` | derived | Legacy alias re-pointed at --teal | Removed once no code reads it |
| `--accent-navy` | `#1e293b` | derived | Legacy alias re-pointed at --ink | Removed once no code reads it |
| `--surface-tint` | `#f8fafc` | derived | Quiet default tag fill | |
| `--success` | `#047857` | sampled | Start buttons, streak, Strong badge (emerald-700) | Solid green darkened one step to pass 4.5:1 with a white label |
| `--success-foreground` | `#065f46` | derived | Success text on success surface (emerald-800) | 7.3:1 on success surface |
| `--success-surface` | `#ecfdf5` | sampled | Strong badge, success callout fill (emerald-50) | |
| `--warning` | `#b45309` | sampled | Warning text and Developing badge (amber-700) | 4.7:1 on page |
| `--warning-foreground` | `#92400e` | derived | Warning text on warning surface (amber-800) | 6.8:1 on warning surface |
| `--warning-surface` | `#fffbeb` | sampled | Tips callout and recommendation fill (amber-50) | |
| `--star` | `#d97706` | sampled | Star rating icons (amber-600) | Darkened from amber-500 to pass 3:1 on card |
| `--flashcard` | `#7c3aed` | derived | Same hue as --violet | |
| `--info` | `#2563eb` | derived | Info follows primary | |
| `--info-foreground` | `#1e40af` | derived | Info text on info surface (blue-800) | 8.0:1 on info surface |
| `--info-surface` | `#eff6ff` | derived | Info callout fill (blue-50) | |
| `--surface-raised` | `#ffffff` | derived | Popovers stay white | |
| `--radius-card` | `16px` | derived | Card corners in the mockups | 16px |
| `--radius-control` | `10px` | derived | Buttons and inputs in the mockups | 10px |
| `--shadow-card` | `0 1px 2px rgba(15, 23, 42, 0.04), 0 1px 3px rgba(15, 23, 42, 0.06)` | derived | Resting cards: border-led, barely-there shadow | |
| `--shadow-raised` | `0 4px 6px -2px rgba(15, 23, 42, 0.05), 0 12px 24px -6px rgba(15, 23, 42, 0.10)` | derived | Popovers and hover elevation | |
| `--gradient-hero` | `linear-gradient(105deg, #dbeafe 0%, #e0f2fe 45%, #ccfbf1 100%)` | sampled | Marketplace hero and promo fills (blue-50 through sky-50 to mint) | |
| `color-scheme` | `light` | derived | Light-only product (spec C4) | |

Contrast pairs enforced by the parity test: body and secondary text on page and card, labels on primary/ink/destructive buttons, semantic foreground-on-surface pairs (success, warning, info, violet, teal, rose), active-nav accent pair, link and star minimums. Text needs 4.5:1, icons and fills 3:1.
