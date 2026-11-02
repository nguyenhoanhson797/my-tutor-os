# Project Charter

## 1. Vision

Build a cloud-hosted learning workspace where people can **discover, create, customize, share, and complete structured interactive courses**, supported by a persistent personal learning agent that understands their goals, background, preferences, and demonstrated knowledge.

The product combines three systems:

1. **Course platform:** structured course authoring, content rendering, assessments, versioning, access control, and portability.
2. **Learning platform:** lesson consumption, practice, progress, revision, and learning plans.
3. **Personal agent platform:** durable learner context, course recommendations, adaptive path/schedule planning, explanations, and feedback.

## 2. Problem statement

An agent-chat-first learning experience creates unnecessary latency and inconsistency. The learner must repeatedly ask the model to explain, wait for generation, and rely on a conversation to deliver what should often be stable instructional content. The proposed product makes authored course content independently useful and predictable, while retaining agent assistance where it creates real value.

## 3. Target users and jobs to be done

| Persona | Primary job | Important needs |
|---|---|---|
| Self-directed learner | Make progress toward a personal or career goal | Ready-to-use courses, structured daily plan, visible progress, low-friction access |
| Course creator / instructor | Turn expertise or source material into a course | Visual editor, AI drafting, assessment blocks, preview, versions, private/public sharing |
| Team / organization admin | Give a group a consistent learning program | Private library, roles, enrollment, reporting, group schedules |
| Marketplace learner | Find trustworthy, relevant course material | Discovery, creator credibility, previews, ratings, clear licenses and version details |
| Platform operator | Run a secure and sustainable SaaS | Tenant isolation, observability, moderation, cost controls, backups |

## 4. Product principles

1. **Content before conversation:** every published lesson can be consumed without an agent turn.
2. **Fast path by default:** navigation, rendering, progress writes, grading of objective questions, and scheduling calculations are deterministic.
3. **Agent is persistent, not omnipresent:** a durable agent identity and memory do not require a permanently running LLM process.
4. **Content and learner state are separate:** one course release can serve many learners; notes, attempts, progress, and mastery are private learner records.
5. **Versioned publishing:** published course releases are immutable; edits create new releases.
6. **Portable by design:** a course can be exported and imported without transferring account secrets or personal learning history.
7. **Safe extensibility:** interactive content uses a controlled component registry and sandbox, not arbitrary scripts in the application origin.
8. **User control:** explain and expose the data that drives personalization; permit correction, opt-out, export, and deletion.
9. **Multi-tenant security from the beginning:** tenant boundaries are enforced on the server and tested, not inferred from frontend filters.
10. **Provider independence:** model providers can be changed without rewriting course or learning domain logic.

## 5. Product outcomes

### Learner outcomes
- Start a lesson immediately, with no model generation required.
- Understand what to study today and why it is recommended.
- Resume work across courses and devices.
- See evidence-based mastery and knowledge gaps rather than opaque AI scores.
- Get optional, context-aware assistance inside a lesson.

### Creator outcomes
- Build a useful lesson manually, with no prompt required.
- Generate an editable course draft from objectives or source files.
- Preview the learner experience before publishing.
- Keep a course private, share it with selected users/groups, publish it publicly, or export it.

### Platform outcomes
- Offer self-service cloud onboarding.
- Operate isolated individual and organization spaces.
- Meter AI usage and protect infrastructure from unbounded generation.
- Support marketplace publishing without leaking learner information.

## 6. MVP definition

The first usable release should prove the new learning model rather than launch a complete marketplace economy.

**MVP must include:**
- Hosted account signup and onboarding.
- Course → Module → Lesson hierarchy.
- Manual lesson builder with a small but useful typed block library.
- Published lesson renderer that works without LLM calls.
- Quiz submission and deterministic grading for objective questions.
- Enrollment, lesson/block progress, and course completion.
- AI-assisted draft generation as an optional workflow.
- Basic learner profile, goals, learning history, and a simple daily plan.
- Private course ownership and user-to-user invite sharing.
- Course export/import using a versioned package format.
- Basic admin operations, observability, backup, and tenant-isolation tests.

**Not required for MVP:** open public marketplace payouts, complex creator revenue share, arbitrary third-party plugins, mobile native apps, full SCORM/xAPI compliance, live classes, certificates with external verification, or a general-purpose visual workflow editor.

## 7. North-star measures and guardrails

| Measure | What it indicates | Initial measurement definition |
|---|---|---|
| Lesson start success | Reliability of core experience | Successful lesson render / lesson open requests |
| Time to first lesson content | No agent wait penalty | p50/p95 from click to meaningful content render |
| Weekly active learners | Habit formation | Unique learners completing a meaningful learning event in 7 days |
| Planned learning completion | Planner usefulness | Planned sessions completed / planned sessions due |
| Assessment evidence density | Learning quality | Learners with recent assessment evidence / active learners |
| Course completion | Course fit and usability | Completions / enrollments, segmented by course and cohort |
| Agent cost per retained learner | Economic viability | Model spend / active learner over a period |
| AI draft acceptance | Creator productivity | AI-generated blocks retained after creator review |

Set numerical targets only after instrumenting an internal pilot and measuring a baseline. Avoid vanity targets that reward short sessions or excessive agent calls.

## 8. Product positioning

> An AI-native learning platform where anyone can create, discover, and learn through structured interactive courses, while a personal AI agent continuously helps them understand what they know, what to learn next, and how to make progress.

The initial differentiation should be **a better learning loop**, not the largest content catalog.
