# Support triage for the first 50 users

One inbox, one on-call person per wave, three severity levels. With 50 users the volume is small; the risk is not volume, it is a real problem going unnoticed because nobody was looking.

## 1. Channels and hours

| Channel | Address or place | Hours |
| --- | --- | --- |
| Email | `{{support_email}}`, with `Reply-To` pointing here | 09:00-17:00 on wave days; best effort otherwise |
| Replies to launch emails | The same inbox if the sender used Reply-To | Same |
| Server alarms | Uptime and disk checks from the runbook | 24/7, paging the infra on-call |

No phone number, no chat channel and no forum in week one. If the owner wants a chat channel, it is one channel, invitation only, and it does not replace the inbox.

## 2. Severity and response targets

Response target means a human reply with what we know and what happens next, not a fix.

| Severity | Definition | Response target | Examples |
| --- | --- | --- | --- |
| P1 | The product is unusable for more than one user, or data is at risk | 1 hour during support hours, and a message to the engineering lead at once | Sign-in or sign-up fails for everyone; a user sees another user's course, note or name; a course or its content disappears; uploads fail for all; the site is down; suspected account takeover |
| P2 | One user is blocked, or a core action is broken with a workaround | Same business day | Verification email never arrives; a quiz will not submit; a course will not publish; an invite link is rejected; a lesson will not open on one browser |
| P3 | Confusing, cosmetic, or a request | 2 business days | A menu item leads to a 404; wording is unclear; a feature is missing; "can you add X" |

Escalate a P2 to a P1 when it turns out to affect several users, and a P3 to a P2 when it blocks the user's stated goal.

## 3. Triage steps

For each new message:

1. **Read it twice.** What did they try to do, and what happened? If both are unclear, ask one question, not five.
2. **Reproduce** with a staff account on the live host, with models off, in the same browser if it matters. Record whether it reproduces.
3. **Classify**: severity, area, type (taxonomy in `FEEDBACK_INTAKE.md`).
4. **Check the known issues** below before you dig. If it is listed, say so, give the workaround, and add a count.
5. **Reply** with what we know, the workaround if any, and when they will hear next. Never promise a fix date.
6. **Record** the ticket in one row, same day.
7. **Escalate**: P1 to the engineering lead and the owner immediately; anything needing code to the engineering lead; anything needing a server action to the infra on-call.

Do not debug on the production database with a user's data in view. If a query is needed, use a read-only role, select aggregate columns only, and never paste rows into a ticket.

## 4. Known issues at launch

Seeded from the readiness assessment. Update this table as things change; it is the first thing the on-call reads each morning.

| Issue | User impact | Workaround | Owner | Status |
| --- | --- | --- | --- | --- |
| Several navigation links return 404 (`/discover`, `/planner` and others) | Dead ends from the menu | Use Today, Courses and Create; do not link to them in emails | Engineering lead | Open |
| AI tutor and agent are off by design | Surfaces are missing or disabled; "where is the AI?" | Explain the pilot scope; it is a decision, not a bug | Owner and engineering lead | By design |
| Single API worker and shared upstream state | Slowness under load | Nothing user-facing; log and watch latency | Infra on-call | Accepted risk |
| Verification mail can land in spam on a new domain | Users cannot confirm | Ask them to check spam, then verify by hand if the owner allows | Owner and on-call | Open until SMTP reputation is warm |
| Google sign-in only if verified on the live host | A failed sign-in via Google | Use email and password; report it | Infra on-call | Verify before wave 1 |

## 5. Reply templates

Keep them short, plain, and free of internal names. Replace the bracketed parts.

**Cannot sign in**

> Hi [name],
>
> Sorry about that. Two things to try, in order: reset the password from the sign-in page, and if that does not work, reply and tell me the exact message you see.
>
> I will check the server side and come back to you today.
>
> [sender]

**Verification email did not arrive**

> Hi [name],
>
> Check the spam folder for a message from [domain] and mark it as not spam if it is there. If it is not, I can confirm the address by hand, which takes a few minutes. Tell me if you want that and I will do it today.
>
> [sender]

**Something is broken and we do not know why yet**

> Hi [name],
>
> Thank you for the detail, that is exactly what I needed. I have reproduced it and it is with the team. I do not have a date yet; I will message you when it changes.
>
> In the meantime, [workaround, or "there is no workaround yet"].
>
> [sender]

**Known dead link**

> Hi [name],
>
> That is a known gap in the pilot, not something you did. The parts that work today are Today, Courses and Create. I have logged the link.
>
> [sender]

**Asking for the AI tutor**

> Hi [name],
>
> The AI tutor is switched off for this pilot, on purpose: we are testing courses, lessons and quizzes first, and the tutor goes on later once those hold up. Your feedback on the course flow is still exactly what we need.
>
> [sender]

**Feature request**

> Hi [name],
>
> Logged, with your reason attached. It will not land during the pilot; the pilot is about making the current flow solid. If it turns out several people ask for the same thing, that changes the order afterwards.
>
> [sender]

**Data or privacy request**

> Hi [name],
>
> I have your request and will confirm in writing within [target the owner sets]. Nothing is deleted before you confirm.
>
> [sender]

## 6. Escalation

| Situation | Go to | How fast |
| --- | --- | --- |
| Cross-tenant visibility, data loss, account takeover | Engineering lead and owner | Immediately, then pause the wave |
| Sign-in, sign-up or email broken for several users | Engineering lead, infra on-call | Within the hour |
| Server down, disk above 85%, backup failure | Infra on-call | Immediately |
| Legal, privacy, refund or press question | Owner | Same day; the on-call does not answer for the company |
| A user asks to speak to a human about the product | Launch lead | Same day |

## 7. What the on-call never does

- Ask for a password, a one-time code or an invite token.
- Ask a user to paste a page's HTML, cookies or local storage.
- Promise a date, a feature, uptime, or that data is safe when it has not been checked.
- Edit or delete a user's course to "fix" a report without their written agreement.
- Share one user's report, name or email with another user.
- Post an invite link, a server address or a log excerpt with tokens in a shared channel.

## 8. Daily and weekly rhythm

Daily, end of support hours:

- Counts: new, open P1/P2, closed.
- The one thing that went wrong most often.
- Anything the next wave's operator must know before 09:00.

Weekly, before the review:

- Ticket counts by severity, area and archetype.
- Median first-response time against the targets.
- The top three issues, each with a proposed action: fix, document, or accept.
- What we changed in the plan as a result.
