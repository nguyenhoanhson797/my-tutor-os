# Invite and onboarding: 50 users in three waves

This is the flow from "we have an email address" to "this person did the thing the product is for". It is written against what the product does today, with the AI agent off.

## 1. The cohort

50 people, chosen by the owner, in three archetypes. The mix matters more than the total, because each archetype has a different path to first success and each one tests a different part of the product.

| Archetype | Share | What they do in the product | What success looks like for them |
| --- | --- | --- | --- |
| Self-directed learner | 25 | Sign up, pick something to learn, enrol, work through lessons, take a quiz | One lesson finished and one quiz attempt in the first 48 hours |
| Teacher or creator | 15 | Sign up, create or import a course, publish a release, invite a few learners | A published course with at least one enrolled outsider |
| Team or org lead | 10 | Sign up, create an organization, invite colleagues, assign a course | Two colleagues joined the organization workspace and one lesson was completed |

Recruiting rules:

- Adults only unless the owner decides otherwise. This is an open question (see `OPEN_QUESTIONS.md`); the invite copy states 18+ by default.
- Real people who will use it, not friends who will click once. Ask each one for a 30-minute window in week one.
- No more than two people from the same team in the same wave, so one team's problem does not fill a wave.
- Keep a private list (name, email, archetype, wave, invited date, activated date, consent to be quoted). Never in the public repo, never in a shared channel.

## 2. How invitations work today

The product has four mechanisms. Only the first two are used at launch.

| Mechanism | Where | Use at launch |
| --- | --- | --- |
| Open sign-up with email verification and Turnstile | `/signup`, `/verify-email` | The only way in. The URL is not published anywhere. |
| Organization invitation | `POST /api/v1/organizations/invitations`, accepted from the invite link | Used by org-lead accounts to bring colleagues into their workspace |
| Course invite | `POST /api/v1/courses/{id}/invites`, received at `/invites/[token]` | Used by creators and org leads to share a course |
| Share link redemption | `POST /api/v1/sharing/redeem` | Available, but not part of onboarding copy in week one |

Important gap: there is no sign-up allowlist or invite-code gate in the product. Turnstile stops bots, not strangers. Until an allowlist exists, control comes from:

1. Not publishing the URL, and sending it only one-to-one in a personal email.
2. Watching `users.created_at` daily for addresses that are not on the list.
3. Disabling unexpected accounts through the operator surface if the owner asks.

An allowlist is a code change and is listed for the engineering lead, not done in this plan. The owner chooses between "unlisted URL, accept the residual risk" and "wait for an allowlist before wave 1" in `OPEN_QUESTIONS.md`.

## 3. Waves

| Wave | People | Day | Watch window |
| --- | --- | --- | --- |
| 0 (staff) | 2 staff accounts | -3 | Full journey with models off, on the live host |
| 1 | 10 (5 learners, 3 creators, 2 leads) | 1 | 09:00-17:00, operator at the keyboard |
| 2 | 20 (10 learners, 6 creators, 4 leads) | 3 | 09:00-17:00 |
| 3 | 20 (10 learners, 6 creators, 4 leads) | 5 | 09:00-17:00 |

Gates before a wave starts:

- No open P1 ticket from the previous wave.
- Verification rate at or above 60% in the previous wave.
- No report of data loss or of seeing another user's material.
- The support inbox was cleared the evening before.

If a gate fails, the wave moves one day; the owner decides whether it moves more.

## 4. The path each user walks

Times are what we tell people to expect, not an SLA.

| Step | Where | Time | What the user sees |
| --- | --- | --- | --- |
| 1. Invite email | inbox | 1 min | Personal note, what this is, what it is not, the link, the support address, the 18+ and pilot terms, one action |
| 2. Sign up | `/signup` | 2 min | Email, display name, password, Turnstile. Google sign-in is available if the owner enabled it and it has been verified on the live host |
| 3. Verify email | `/verify-email` | 1 min | The verification email arrives within a minute. If it does not, the invite email says to reply and an operator verifies by hand if the owner allows it |
| 4. First sign-in | `/signin` | 1 min | Lands in the product, not on a marketing page |
| 5. Onboarding questions | in-product onboarding | 1 min | Pace (how many minutes, which weekdays) and how much guidance they want. Skippable. The answers feed the planner and progress views |
| 6. First success | `/learn/today`, `/learn/courses`, `/create/courses` | 10-20 min | Learner: enrol in a course and finish the first lesson. Creator: create or import a course and publish. Lead: create the organization and invite one colleague |
| 7. Nudge if stuck | email | - | Day 2 and day 4 nudges, each with one action and the support address |
| 8. Week-one ask | email plus short form | 5 min | Six questions and an offer of a 15-minute call |

The invite email must link to the sign-up page only. Do not deep-link into a course: a course invite link for someone without an account creates a second, confusing sign-up path, and the invite token is a secret.

### The one-line promise for each archetype

- Learner: "Pick a subject, work through a short lesson, and take the quiz to see what stuck."
- Creator: "Turn material you already have into a course, publish it, and share it with a few people."
- Lead: "Give your team one place for a course, and see who has worked through it."

No archetype is promised an AI tutor, chat, automatic grading or generated lessons in week one.

## 5. What "onboarded" means

A user is **activated** when, within 48 hours of first sign-in, they have an enrolment and at least one learning activity row (a finished block or a submitted attempt). Creators and leads activate on publication or on a second member joining, because their first success is structural, not a lesson.

A user is **retained in week one** when they have a learning activity on day 5-7.

A user is **stuck** when they verified but have no enrolment after 48 hours, or enrolled but have no activity after 72 hours. Stuck users get one nudge and, if they reply, a human.

Definitions map to tables in `WEEK_ONE_METRICS.md`.

## 6. Known dead ends, and what to say

| Dead end | What the user sees | What the operator says |
| --- | --- | --- |
| Some navigation links still return 404 | A blank or error page from a menu item | "That area is not part of the pilot; use Today, Courses and Create." Report it to the engineering lead as a known issue |
| Agent and tutor surfaces are off | Missing or disabled buttons | "The AI tutor is off during the pilot on purpose. The pilot is about courses, lessons and quizzes." |
| Verification email in spam | Nothing in the inbox | Check spam, add the from-domain to contacts, reply if it is still missing after 10 minutes |
| Single API worker | Slowness under load | Nothing to say to the user; log it as a performance ticket. Do not promise a fix date |
| Google sign-in unverified | An error after choosing Google | Use email and password, and report it. Google sign-in is only offered if section 10 of the runbook passed on the live host |

## 7. Per-wave operator checklist

Before sending:

- [ ] The live URL answers, the certificate is valid, and `/signup` loads from a clean browser profile.
- [ ] One staff account signs up, verifies, onboards, enrols, finishes a lesson and submits an attempt, with models off, in the last 24 hours.
- [ ] A verification email from the production sender lands in Gmail and Outlook, not only in Mailpit.
- [ ] The privacy policy, terms and AGPL source link are reachable from the sign-in page.
- [ ] The support inbox is monitored and the on-call name is known.
- [ ] The wave list is final, deduplicated, and checked for typos in the domain part.
- [ ] The metrics query for yesterday ran and the numbers were written down.

While the wave is live:

- [ ] Answer every reply within the support targets.
- [ ] Watch sign-ups against the invite list every two hours.
- [ ] Send the day-1 "did it work" note only to people who have not verified.
- [ ] Log every issue with the taxonomy in `FEEDBACK_INTAKE.md`.

After the wave:

- [ ] Write the funnel numbers for the wave.
- [ ] Send day-2 nudges to the stuck.
- [ ] Send the wave summary to the engineering lead: invitations sent, verified, activated, top three issues, gate result.
- [ ] Decide: next wave, delay, or pause.

## 8. Pausing and undoing

Pause the cohort when any of these is true:

- A user reports seeing another user's course, note or profile.
- Data is lost or a course cannot be opened by its owner.
- Sign-in fails for more than one user in an hour.
- The server is down, or disk is above 85%.
- The owner asks.

Pausing means: stop sending invites, tell the current wave in one short email that we are looking at it, keep the support inbox open, and hand the issue to the engineering lead and infra on-call. Do not delete accounts to "clean up" during an incident; disabling is reversible and deletion is not.

Removing a user at their request: disable the account, confirm in writing, and follow the deletion procedure the owner approves once the privacy policy exists. Until then, record the request and tell the user when it will be done.
