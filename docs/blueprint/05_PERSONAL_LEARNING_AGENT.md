# Personal Learning Agent — Persistent Intelligence, Not Persistent LLM Runtime

## 1. Core concept

Every account has a durable **Master Learning Agent identity** composed of profile, structured memory, learning history, goals, tool permissions, and planning state. It is not a continuously running model session. Model calls happen on demand or through bounded background jobs.

## 2. Responsibilities

- Understand learner profile, goals, prior experience, and stated preferences.
- Recommend courses and explain relevance.
- Build and revise learning paths across multiple courses.
- Propose daily and weekly schedules.
- Explain lesson content grounded in the current course/lesson.
- Diagnose possible knowledge gaps from actual evidence.
- Generate revision activities and practice prompts.
- Summarize progress and suggest next steps.
- Remember explicit preferences and useful learner context subject to user controls.

## 3. Memory architecture

Use multiple stores with distinct responsibilities:

| Store | Source of truth | Examples |
|---|---|---|
| Structured learner profile | Relational DB | Goals, skills claimed, time availability, preferences |
| Learning event history | Event/relational store | Started/completed lesson, quiz score, revision result |
| Mastery evidence | Relational DB | Skill/concept, score, source attempt, timestamp, confidence |
| Semantic memory index | Derived index | Retrieve relevant free-text facts/notes when useful |
| Conversation/session data | Conversation store | Chat messages and task context |
| Agent plan | Relational DB | Current goals, path, schedule, proposed changes, status |

Vector embeddings are an index, not the canonical record. Every durable memory should have provenance: who/what created it, source evidence, confidence, created/updated time, and whether user-confirmed.

## 4. Memory safety and quality

- Separate observed facts, user-provided facts, inferred hypotheses, and temporary context.
- Do not turn a single quiz miss into a permanent profile fact.
- Use confidence and recency; decay or expire weak evidence.
- Ask before storing sensitive or surprising personal inferences.
- Make memory inspectable, editable, exportable, and deletable.
- Do not use one tenant's memory to serve another tenant.
- Do not copy private reflection answers into shared course analytics.
- Allow the learner to disable personalization while still using courses.

## 5. Agent execution model

```text
Domain event / user request
   → policy + permission check
   → retrieve scoped learner/course context
   → deterministic tools where possible
   → LLM call only when needed
   → structured result + provenance
   → validate and apply only permitted changes
   → audit event + user notification
```

Agent tasks should be bounded by:
- Tenant/user scope.
- Allowed tools and read/write permissions.
- Max duration, token budget, retries, and model tier.
- Idempotency key.
- Output schema and validation.
- Human confirmation for high-impact changes.

## 6. Event-driven triggers

Recommended triggers:
- New learner goal → propose diagnostic and learning path.
- Course enrollment → map course outcomes to learner goals.
- Lesson completion → update evidence and planner.
- Quiz/assessment submitted → update mastery estimates and recommendations.
- Repeated errors → propose review or alternate explanation.
- Planned session missed → ask whether to reschedule; don't silently move many tasks.
- Course release updated → summarize changes and propose upgrade impact.
- User profile changed → re-evaluate affected plans.

Do not trigger a complete agent reflection for every click. Batch low-value events and trigger only when a meaningful threshold or explicit user request occurs.

## 7. Deterministic vs agentic responsibilities

| Capability | Preferred implementation |
|---|---|
| Load/render published lesson | API + renderer, no LLM |
| Save progress | API, idempotent write |
| Score objective quiz | Deterministic evaluator |
| Calculate completion | Backend rules |
| Due-date / spaced review calculation | Scheduling algorithm |
| Summarize long answer | LLM optional |
| Explain selected content | LLM grounded in lesson + profile |
| Suggest next course | Ranking + optional agent rationale |
| Diagnose knowledge gaps | Evidence rules + model-assisted explanation |
| Build a new learning path | Agent proposal + validated planner |
| Revise schedule | Agent proposal + user confirmation |

## 8. Mastery model

Represent mastery per skill/concept as an estimate supported by evidence, not an unquestionable scalar. Store:
- skill/concept taxonomy ID and version;
- evidence events and their type;
- assessment score / correctness / rubric outcome;
- recency and number of attempts;
- estimated confidence and update rule version;
- evidence provenance.

Initial approach: transparent rules with recency weighting and evidence types. Do not begin with an opaque Bayesian model if the product cannot explain it. Compare later against simple baselines.

## 9. Learning planner

Inputs:
- user goal and target date;
- available minutes/time windows;
- course lesson durations and prerequisites;
- learner's progress and evidence;
- revision due dates;
- explicit user priority and exclusions.

Output:
- daily/weekly plan items with reason, estimated minutes, objective, source course/lesson, and optional deadline;
- constraints and tradeoffs;
- confidence / assumptions;
- actions: accept, edit, skip, snooze, reschedule.

Use deterministic scheduling for availability and due dates. Use agent reasoning for priority/sequence when there are ambiguous tradeoffs. Preserve learner agency and avoid guilt-inducing nudges.

## 10. Agent tools (initial contract)

Read tools:
- `get_learner_profile(user_id)`
- `get_goals(user_id)`
- `get_learning_history(user_id, filters)`
- `get_mastery_evidence(user_id, skill_ids)`
- `get_course_release(course_release_id)` (only if authorized)
- `get_lesson_context(lesson_id)` (only if enrolled/authorized)
- `get_schedule(user_id, range)`

Write/proposal tools:
- `propose_learning_path(...)`
- `propose_schedule_changes(...)`
- `save_user_confirmed_preference(...)`
- `create_practice_draft(...)`
- `create_course_draft(...)`

Write tools should distinguish proposal from execution. Agent can draft immediately; execution of schedule changes, publication, enrollment purchases, and sharing permission changes must require explicit user authorization.

## 11. Evaluation

Track:
- factual grounding and cited evidence rate;
- useful recommendation acceptance rate;
- false knowledge-gap rate;
- schedule suggestion completion and override rate;
- user correction rate for memory facts;
- latency and model cost per task;
- cross-tenant leakage test results;
- rate of unsupported or unsafe generated block payloads.

Evaluate with real learner tasks and adversarial tests, not only LLM-as-judge.
