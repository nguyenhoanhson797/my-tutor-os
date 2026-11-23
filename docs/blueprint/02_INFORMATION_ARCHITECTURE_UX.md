# Information Architecture & UX Reference

## 1. Navigation model

Recommended primary navigation:
- **Learn:** Today, My Courses, Learning Path, Planner, Progress.
- **Discover:** Marketplace, categories, saved courses, creator/organization collections.
- **Create:** My Courses (authoring), course builder, asset library, AI drafts.
- **Agent:** companion drawer / dedicated conversation, profile, goals, memory review.
- **Workspace:** personal or organization context switcher.

Do not make Chat the only top-level destination. The agent should be available contextually in Learn, Create, and Discover.

## 2. Learner home dashboard

The home page should answer four questions without a conversation:
1. What should I do today?
2. Where did I leave off?
3. Am I making progress toward my goal?
4. What does my agent recommend, and why?

Recommended composition:
- Header: search, notifications, workspace/account.
- Today panel: scheduled lessons and estimated duration.
- Continue-learning card with current lesson and progress.
- Knowledge snapshot with confidence/evidence and last assessed date.
- Recommended courses linked to goals/gaps.
- Agent insight panel with explanation and one-click actions.

See `docs/design/mockups/01-learner-dashboard.png`.

## 3. Lesson reader

The reading experience should be clean, content-first, and fast:
- Breadcrumb and course/module/lesson context.
- Left outline rail (collapsible).
- Center lesson content.
- Optional right rail for notes, resources, or agent help.
- Persistent progress and next/previous navigation.
- Each interactive block exposes accessible controls and clear completion state.

A learner can collapse the agent rail and complete the whole lesson offline from already loaded content where practical. Do not stream AI prose for blocks that are already published.

## 4. Course editor

Recommended desktop structure:
- Left: course outline tree and add/reorder operations.
- Center: WYSIWYG block canvas using the same renderer as the learner view.
- Right: properties for the selected lesson or block, with a separate AI Assist tab.
- Top: draft status, preview, save, publish, version history.

AI should operate on a selected lesson/block or a clearly scoped task. It must return structured draft data, not arbitrary UI markup. Users retain control over edits and publication.

See `docs/design/mockups/02-course-lesson-editor.png`.

## 5. Marketplace

Course cards should show:
- Course title and short outcome-oriented description.
- Creator / organization.
- Level, language, duration, module/lesson count.
- Price/free label if monetization is enabled.
- Rating plus review count only when enough verified reviews exist.
- Last updated and version.
- License / reuse summary.

Filters: topic, level, duration, language, format, price, rating, creator, and organization. Add course detail page with objectives, syllabus, sample lesson, required prerequisites, accessibility/support, creator identity, license, version history, and review policy.

See `docs/design/mockups/03-course-marketplace.png`.

## 6. Master Agent UI

Use an assistant drawer or side panel with distinct contexts:
- **Ask:** answer a question grounded in current lesson/course and learner context.
- **Plan:** propose a learning path/schedule.
- **Review:** summarize performance and identify evidence-backed gaps.
- **Create:** assist a creator with selected course content.

Agent outputs should show:
- What it used (goal, completed lesson, recent assessment, preference).
- What it proposes.
- Expected time/impact where measurable.
- Accept / edit / dismiss controls.

Avoid faux “online” status for a non-running agent. The agent is an on-demand service; indicate task state such as Ready, Working, Needs review, or Failed.

## 7. Responsive UX

- Mobile learner reader is a first-class target: single content column, compact course outline, sticky progress/navigation, interactive controls that fit touch targets.
- Course creation can be desktop-first for MVP but must remain usable on tablet.
- Do not require drag-and-drop; provide keyboard accessible move controls and actions.
- Large media and file blocks need responsive sizing and accessible fallback text.

## 8. UI design direction

The included mockups use a clean light theme, deep navy text, pale blue surfaces, teal/blue actions, restrained shadows, and clear information density. This is a visual direction only. Do not reproduce generated text or synthetic course details as real content.
