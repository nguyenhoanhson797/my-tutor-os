# 02 — Intents and evidence (PO/UX)

Status: review
Date: 2026-11-05
Owner: UI architecture

> **Provisional.** No learners, creators, admins, or operators were observed for this plan. Evidence comes from the three mockups, `docs/01`–`docs/08`, and the compiled read endpoints. Every row is marked `none` for observational evidence. Do not lock the shell on this ranking; run the validation plan below first.

## Evidence status

| Status | Meaning | Used here |
|---|---|---|
| `observed` | Watched a real task | 0 intents |
| `instrumented` | Usage data measured | 0 intents |
| `interviewed` | User stated the job | 0 intents |
| `none` | Derived from documents, mockups, contract | All intents |

## Intent table

| # | Intent | Trigger | Decision | Cost if wrong | Frequency | Surface | Evidence | Confidence |
|---|---|---|---|---|---|---|---|---|
| I1 | What do I do today? | Open app / start of session | Start the next scheduled lesson | Wasted session; due date missed | Daily | Today | `none` — mockup agenda + `plans/today` + assignments | Medium |
| I2 | Where did I leave off? | Return after a break | Resume the right lesson/block | Re-reading; frustration | Daily | Today, Lesson | `none` — `resume_lesson_id`, `resume_block_id` | High |
| I3 | What must I build, fix, or publish next? | Open Studio | Edit, validate, publish | Broken release; blocked launch | Daily / weekly | Studio overview, Builder | `none` — draft revision + validate issues | High |
| I4 | Why is this the next lesson? | See a suggested item | Accept, reorder, or skip | Mistrust; ignored plan | Daily | Today (rationale chip) | `none` — plan item `rationale` | Medium |
| I5 | Am I actually learning it? | Weekly review / after an attempt | Continue, review, or change strategy | False confidence; wasted study | Weekly | Progress | `none` — mastery topics + evidence | Medium |
| I6 | Is my plan realistic? | New goal / missed session | Edit, skip, snooze, reschedule | Abandonment; guilt | Weekly | Planner | `none` — plan schedule + availability | Medium |
| I7 | Is this course worth starting? | Discover / shared link | Preview, save, enroll | Wasted time; bad fit | On demand | Explore, Listing detail | `none` — listing + signed-in preview | Medium |
| I8 | Can I use this with my group? | Organization admin | Assign, share, or request access | Duplicate work; policy breach | On demand | Listing detail, Organization | `none` — grants + library + assignments | Medium |
| I9 | Is this listing safe to stay public? | Operator queue | Approve, suspend, restore, remove | Harmful content stays public | On demand | Operate | `none` — listing state + reports + audit | High |
| I10 | Why did the agent recommend this? | Read a recommendation | Accept, edit, dismiss | Ignored advice; privacy concern | Hover / weekly | Today agent rail | `none` — recommendation `reason` + provenance | Medium |
| I11 | What changed in this release? | New release notice | Upgrade, stay pinned, export | Lost progress; surprise content | On demand | Releases, upgrade preview | `none` — release diff + upgrade preview | High |
| I12 | Who approved or removed this? | Audit / appeal | Restore, dismiss, escalate | Unaccountable moderation | On demand | Operate audit | `none` — moderation audit | High |
| I13 | What evidence supports this level? | See `developing` / `strong` | Trust or discount the estimate | False confidence | Hover | Progress | `none` — evidence rows + confidence | Medium |
| I14 | What does this course require first? | Course card / overview | Start or defer | Dead end mid-course | Hover | Course, Listing | `none` — prerequisite IDs | Medium |
| I15 | Can I reuse this content? | Listing / export | Export, remix, attribute | License breach | On demand | Listing, Releases | `none` — license expression + provenance | High |

## Ranking by frequency × consequence

| Tier | Intents | Surfaces | Why this order |
|---|---|---|---|
| **Daily** | I1, I2, I3, I4 | Today, Studio overview, Builder | High frequency; a wrong next action costs the session |
| **Weekly** | I5, I6, I10 | Progress, Planner, Today rail | Lower frequency; wrong inference costs trust over time |
| **On demand** | I7, I8, I9, I15 | Explore, Listing detail, Organization, Operate | Triggered by a decision; consequence is high but bounded |
| **Audit** | I11, I12, I13, I14 | Releases, Audit, Progress hover, Course hover | Low frequency; consequence is accountability or a dead end |
| **Hover** | I10, I13, I14, I15 | Popovers only | Must never require navigation |

## Surface allocation

| Surface | Intents | Primary question | Evidence source |
|---|---|---|---|
| Today | I1, I2, I4, I10 | What do I do now? | `plans/today`, `enrollments?summary`, `recommendations`, `streak` |
| Lesson reader | I2, I5 | Where am I, and what is this? | enrollment lesson, progress, attempts |
| Studio overview | I3 | What is blocked? | courses, validate, proposals, jobs |
| Builder | I3, I11 | What must I fix? | course draft, validate, releases |
| Progress | I5, I13 | Am I learning it? | `mastery/topics`, `mastery` |
| Planner | I6 | Is the plan realistic? | goals, plans, profile |
| Explore | I7, I14, I15 | Is this worth starting? | catalog listings, featured, collections |
| Listing detail | I7, I8, I14, I15 | What is this, exactly? | listing detail, reviews (auth) |
| Organization | I8 | Is the program on track? | library, assignments, aggregate report |
| Operate | I9, I12 | Is this safe? | admin listings/reports/audit |

## Validation plan

| Test | Participants | Method | Pass signal |
|---|---|---|---|
| First-run comprehension | 5 learners | Ask “what would you do next?” on Today | 4/5 name the next lesson and why |
| Resume accuracy | 5 learners returning after 48h | Observe first click | 5/5 land on the stored resume block |
| Publish gate | 5 creators | Give a draft with 2 validation issues | 5/5 name both issues before clicking Publish |
| Catalog decision | 5 visitors | Give a listing and a goal | 4/5 can state fit, prerequisites, and preview availability |
| Admin aggregate | 5 org admins | Show Reporting + a learner view | 5/5 can state that individual data is not shown |
| Operator queue | 3 operators | Triage one report | 3/3 find the evidence and the legal transition |

Instrumentation to add before locking:

- time from Today load to lesson start;
- resume click-through rate vs first item in list;
- validate → publish conversion and failure code frequency;
- listing detail → preview → enroll funnel;
- plan item override rate (edit/skip/snooze);
- agent recommendation accept/dismiss rate.

Until these run, treat the ranking as a hypothesis. The wireframes are designed to be testable, not final.
