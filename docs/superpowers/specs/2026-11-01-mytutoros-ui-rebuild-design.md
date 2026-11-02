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
| C3 | Three layouts, one per mockup: **AppShell** (left sidebar, mockup 01) for learning; **MarketShell** (top nav, mockup 03) for Discover and all public pages; **StudioShell** (top bar with course tabs, mockup 02) for the builder. They share header parts: search, notifications, avatar menu. | D4: panel-for-panel fidelity. The mockups use different chrome. |
| C4 | New theme `mytutor` added as a token block beside DeepTutor's `light/dark/snow/glass`. It becomes the default and only product theme. Dark mode is out of scope for this rebuild. | DeepTutor's design system is CSS-variable based; restyling is a token change plus component work, not a rewrite. |
| C5 | Course content stays the platform block list (14 block types, `deeptutor/platform/content/registry.py`). The builder canvas edits that list directly. BlockNote is used only inside `rich_text` blocks, with markdown round-trip. | Keeps one source of truth, the existing validation, answer-key separation and learner projection. A full BlockNote document model would need a lossy two-way conversion for every block type. |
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
- S3 Builder, tab **Builder** (mockup 02): outline tree (modules, lessons, assessments; drag to reorder; add module, add lesson), block toolbar (add block, undo, redo, text formatting, insert image, video, code, link, list), canvas (blocks rendered as learners see them, edited in place, drag handles, drop zones), properties panel (Lesson settings: title, estimated time, difficulty, objectives, prerequisites; or Block settings for the selected block), content block palette (drag onto canvas), AI Assist card, Agent chat panel (toggle), proposal diff overlay, lesson progress footer.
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

## 7. Theme tokens (Task 1.1, 2026-11-01)

This section is the reference for the `:root.theme-mytutor` values. Three places must match it: `shared/theme/mytutor-tokens.ts`, the block in `app/globals.css`, and the antd theme (Task 1.2). `tests/design-token-parity.test.ts` checks all three, and checks the contrast pairs below. Sampled values come from `assets/mockups/01-learner-dashboard.png` and `03-course-marketplace.png` at 1440 px. Where the brief value failed the contrast rules, a darker value is used and the reason is noted.

Source column: `sampled` (measured in the named region), `brief` (kept from the plan), `derived` (copied from another token by the rule in the region column), `new` (no mockup colour; chosen to meet the contrast rules).

| Token | Value | Source | Region, cluster or rule | Note |
| --- | --- | --- | --- | --- |
| `--background` | `#fbfaf9` | sampled | Dashboard page area, most common colour (461,128 pixels, tolerance 3) | Warm off-white; brief #F5F8FC not found in mockups |
| `--foreground` | `#001542` | sampled | Darkest pixels in the "Good morning" heading (dashboard, x 333-630, y 98-128) | 17.71:1 on card |
| `--card` | `#ffffff` | sampled | Card fill, most common white on dashboard and marketplace | |
| `--card-foreground` | `#001542` | derived | Same as `--foreground` (text on card) | |
| `--popover` | `#ffffff` | derived | Same as `--card` | |
| `--popover-foreground` | `#001542` | derived | Same as `--foreground` | |
| `--primary` | `#136de6` | sampled | Marketplace blue cluster within tolerance 14 of #1470E8 (34,424 pixels); the editor shows #2874EE | 4.82:1 with white labels |
| `--primary-foreground` | `#ffffff` | sampled | White button labels on primary | |
| `--secondary` | `#f4f9fe` | derived | Same as `--surface-tint` | |
| `--secondary-foreground` | `#001542` | derived | Same as `--foreground` | |
| `--muted` | `#f4f9fe` | derived | Same as `--surface-tint` | |
| `--muted-foreground` | `#48617c` | sampled | Darkest pixels in the dashboard subtitle (x 333-800, y 140-156) | 6.41:1 on card |
| `--accent` | `#eef4fc` | brief | Brief surface tint #EEF4FC; no mockup role | |
| `--accent-foreground` | `#001542` | derived | Same as `--foreground` | |
| `--destructive` | `#b91c1c` | new | No red in the mockups; chosen so error text passes 4.5:1 on page and card and on the 5% and 10% tints | 6.21:1 on page, 6.47:1 on card; 5.25:1 to 5.97:1 on the 10% and 5% tints. The brief has no destructive token |
| `--destructive-foreground` | `#ffffff` | derived | White label on destructive | 6.47:1 |
| `--border` | `#e3eaf3` | sampled | Card edge, marketplace cluster (2,756 pixels, tolerance 3) | Brief value confirmed; dashboard edge is #E4EBF1 |
| `--input` | `#e3eaf3` | derived | Same as `--border` | |
| `--ring` | `#136de6` | derived | Same as `--primary` (focus ring) | |
| `--overlay` | `rgba(14, 42, 71, 0.42)` | brief | Brief navy #0E2A47 at 42 % (modal scrim); no mockup scrim | |
| `--accent-teal` | `#078075` | sampled | Start buttons and check marks, dashboard cluster (6,200 pixels, tolerance 14) | Brief #0F6B5F changed; 4.82:1 with white labels |
| `--accent-navy` | `#193e59` | sampled | Continue lesson button fill, dashboard (x 838-858, y 386-392) | Brief #16324F changed; 11.20:1 with white |
| `--surface-tint` | `#f4f9fe` | sampled | Lesson row tint, dashboard (x 290-300, y 300-310) | Brief #EEF4FC changed |
| `--success` | `#16a34a` | brief | No green in the mockups; brief kept | 3.30:1 on card, 3.16:1 on page. Icons and fills only. Text uses `--success-foreground` |
| `--success-foreground` | `#14532d` | new | Text on success surface | 8.30:1 on `--success-surface` |
| `--success-surface` | `#e9f8ef` | new | Light green alert and chip fill; no mockup sample | |
| `--warning` | `#b45309` | new | Brief #F59E0B failed: 2.15:1 on card, as text or fill. Darkened to amber-700 | 5.02:1 on card, 4.82:1 on page. Used by `ActivityMark` text and `StatusDot` fill |
| `--warning-foreground` | `#7a4a00` | new | Text on warning surface | 7.02:1 on `--warning-surface` |
| `--warning-surface` | `#fff7e6` | new | Light amber alert and chip fill; no mockup sample | |
| `--flashcard` | `#7c3aed` | brief | No violet in the mockups (only the indigo banner pixels #5A5CD3); brief kept | 5.70:1 on card. No product use yet |
| `--info` | `#136de6` | derived | Same as `--primary` | 4.82:1 on card |
| `--info-foreground` | `#0b3d91` | new | Text on info surface | 8.91:1 on `--info-surface` |
| `--info-surface` | `#eaf2fe` | new | Light blue alert and chip fill; no mockup sample | |
| `--surface-raised` | `#ffffff` | derived | Same as `--card` | |
| `--radius-card` | `12px` | brief | Cards | |
| `--radius-control` | `8px` | brief | Controls | |
| `--shadow-card` | `0 1px 2px rgba(14, 42, 71, 0.06)` | brief | Card shadow | |
| `--shadow-raised` | `0 16px 40px rgba(14, 42, 71, 0.12)` | new | Raised surfaces (menus, dialogs); no mockup sample | |
| `color-scheme` | `light` | derived | Dark mode is out of scope (spec C4) | |

### Deviations from the brief and the reason

- `--background`, `--foreground`, `--muted-foreground`, `--primary`, `--accent-teal`, `--accent-navy`, `--surface-tint`: the sampled mockup value replaces the brief value, because the mockups are the visual reference.
- `--warning`: darkened from #F59E0B to #B45309. The brief value fails 4.5:1 for text and 3:1 for icons and fills on white. Amber text is used in the product, so the darker value keeps the role.
- `--success`: the brief #16A34A is kept. It passes 3:1 for icons and fills on white and on the page, but fails 4.5:1 for text (3.30:1). Text in success state uses `--success-foreground`, and the parity test checks that pair.
- `--destructive`: not in the brief. Added because product code uses destructive text and buttons. #B91C1C (Tailwind red-700) is used because #DC2626 gives 3.98:1 for error text on the 10% tint over the page, below 4.5:1. #B91C1C passes 4.5:1 on the page, on the card, and on both tints.
- `--flashcard`: brief kept. No violet appears in the mockups, and the token has no product use yet.
- Every `new` and `derived` value above is covered by a contrast pair or parity check in `tests/design-token-parity.test.ts`.
