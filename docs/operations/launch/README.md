# Launch operations: first 50 users

This folder is the operating plan for the first 50 real users of My Tutor OS on the cloud host. It is documentation only: it describes what the team sends, asks, watches and answers. It does not change the product, and nothing here creates accounts, resources or spend.

Read `../CLOUD_MVP_RUNBOOK.md` first for the server, deploy and go-live checks. The readiness report of 2026-11-23 is the input for this plan.

## What is in here

| Document | Use it for |
| --- | --- |
| `INVITE_AND_ONBOARDING.md` | Who the 50 users are, how they are invited in waves, and the exact path each one walks from invite to first success |
| `WELCOME_EMAIL.md` | Copy for the invite, welcome, nudge and week-one emails, with sending rules |
| `FEEDBACK_INTAKE.md` | Where feedback lands, the week-one question set, tagging, and what we do with it |
| `SUPPORT_TRIAGE.md` | Severity levels, response targets, triage steps, escalation, and reply templates |
| `WEEK_ONE_METRICS.md` | Funnel and guardrail metrics, how to read them from the database without new code, targets, and decision rules |
| `OPEN_QUESTIONS.md` | Decisions only the owner can make, each with what it blocks and the default we will use if it is unanswered |

## Fixed decisions this plan is built on

- The AI tutor and agent stay **off** for launch (`PLATFORM_AGENT_ENABLED=false`). No email, page or reply in this plan promises tutoring, chat, auto-grading or generated content.
- Hosting is one Hetzner 16 GB VM with Docker Compose, deployed from `monolith/deploy/compose.prod.yaml`.
- The cohort is **50 invited people in three waves**, not an open sign-up.
- There is no public catalogue at launch. Courses are reached through personal invites, course invites and share links.
- The pilot is free, with no service-level agreement. Support is best effort within the targets in `SUPPORT_TRIAGE.md`.
- Everything user-facing is English at launch.

## Week one at a glance

| Day | What happens | Gate before moving on |
| --- | --- | --- |
| -3 | Account, SMTP, domain, Turnstile and Google checks pass on the live host; one staff account completes the full journey with models off; privacy policy and terms pages are live | Smoke test recorded in the runbook, section 11 |
| 1 | Wave 1: 10 users (mix of learner, creator, lead). Operator on watch 09:00-17:00 | No P1 open, verification rate above 60%, no cross-tenant or data-loss report |
| 2 | Fix the top blocker, answer every Wave 1 reply, send day-2 nudges | At least half of Wave 1 activated |
| 3 | Wave 2: 20 users | Same gates as Wave 1 |
| 5 | Wave 3: 20 users | Same gates |
| 7 | Week-one review: funnel, top five issues, one decision to keep, pause or change | Written review to the engineering lead |

Waves only move forward on the gates. If a gate fails, the wave waits; the cohort is small enough that a delay costs nothing and a broken first impression costs the cohort.

## Roles

| Role | Who | Owns |
| --- | --- | --- |
| Launch lead | this assistant (launch ops) | This plan, the invite list, the wave gates, the week-one review |
| On-call operator | owner or a named person, one per wave | Support inbox, triage, nudges, daily metric read |
| Engineering lead | Engineering lead | Product and data questions, blocking bugs, any change to scope |
| Owner | the owner | Accounts, domain, SMTP, budget, legal pages, and every item in `OPEN_QUESTIONS.md` |
| Infra on-call | owner or the person with SSH | Server alarms, restores, deploys |

## Rules that apply to every document here

- Never print, paste or store a secret, token, invite link with a token, or a user's password. Invite links are sent one-to-one and never posted in a shared channel.
- Never ask a user for their password or for a screenshot that shows one.
- Aggregate numbers only when reporting. A single user's story is shared only with their consent and without their email address.
- Do not promise dates, features or uptime beyond what is written here.
- Anything that needs a code change is raised with the engineering lead, not done on the side.
