# Feedback intake

The goal of week one is not a feature list. It is to learn which parts of the product a real person can get through alone, and which parts need a person in the loop.

## 1. Channels

| Channel | What lands there | Who reads it | Where it is recorded |
| --- | --- | --- | --- |
| Reply to any launch email | The best feedback, because it is unprompted | On-call operator | Ticket log, same day |
| Support address `{{support_email}}` | Bugs, access problems, questions | On-call operator | Ticket log, same day |
| Week-one form (six questions) | Structured answers, one per user | Launch lead | Private sheet, within 24 hours |
| 15-minute calls, 5 users | The "why", and the workarounds people invented | Launch lead | Notes in the sheet, no recording unless the user asks |
| In-product contact link | Not available today; it needs a code change | - | Raised to the engineering lead as a gap |
| Passive signals | Where people stop: funnel and error logs | Launch lead | `WEEK_ONE_METRICS.md` |

There is no in-app feedback button in this build. Do not promise one. Email and the form are enough for 50 people if the operator answers.

## 2. The week-one form

Six questions, all optional except the first, one screen if the form tool allows it. Plain language, no product jargon, no Net Promoter Score (one number tells us nothing at this size).

1. What did you try to do first?
2. Did it work? (Yes / Partly / No, plus one line)
3. What was confusing or missing?
4. How long did it take to get to something useful? (under 5 min / 5-15 / 15-30 / longer / never)
5. Would you use this again next week for the same task? (Yes / Maybe / No, and why in one line)
6. May we quote your answer, without your name, in our notes? (Yes / No)

Rules for the form: no password field, no file upload, no request for course content, and a visible line saying answers are stored for 90 days and used only to improve the pilot.

## 3. What a good ticket contains

Every item, whether it came by email, call or form, is recorded once, in one row:

| Field | Values |
| --- | --- |
| Date | ISO date |
| User reference | A short id or initials, never the email in the sheet |
| Archetype | learner / creator / lead |
| Area | auth, onboarding, course, lesson, quiz, upload, sharing, organization, performance, other |
| Type | bug / confusion / request / praise / question |
| Severity | P1 / P2 / P3 (see `SUPPORT_TRIAGE.md`) |
| What happened | The user's words, quoted |
| What they expected | One line |
| Reproduction | Steps, browser, whether it happened twice |
| Status | new / reproduced / escalated / answered / closed |
| Link | Ticket id, PR or issue if one exists |

The taxonomy is small on purpose. If an item fits nowhere, it is `other`, and `other` growing is itself a finding.

## 4. From feedback to a decision

Daily, in 15 minutes:

1. Read everything new.
2. Classify and de-duplicate. Three people hitting the same wall is one item with a count.
3. Anything that is data loss, cross-tenant visibility, or blocks sign-in for more than one person goes to the engineering lead immediately and pauses the wave.
4. Answer the user the same day with what we know, even if the answer is "we saw it, it is on the list".
5. Write the top three of the day down. A list of thirty items is not a list.

Weekly, before the review:

- Count items by area and by type.
- Name the single biggest blocker and the single most common confusion.
- Propose one fix, one doc or copy change, and one thing to stop doing.
- Anything that needs code goes to the engineering lead as a written change request with the ticket count behind it; nothing is implemented from this plan.

## 5. Storage and consent

- The ticket log and the form answers live in one private place, owned by the launch lead, not in this repository.
- No secrets, passwords, invite tokens, full email bodies with personal data, or course content in the log.
- Quotes are used without names and only where question 6 says yes.
- Delete raw form answers and call notes 90 days after the last wave unless the owner extends it.
- If a user asks what we hold about them, answer with what is in the log and delete it if they ask. Record the request and the date.

## 6. What we do not collect in week one

- No session recordings or screen capture.
- No analytics that identifies a person beyond the account itself.
- No health, financial or family information, and nothing from anyone under 18 unless the owner has decided otherwise in `OPEN_QUESTIONS.md`.
- No competitor comparisons, no pricing expectations beyond "would you pay" if the owner asks it; that is a product decision, not a support one.
