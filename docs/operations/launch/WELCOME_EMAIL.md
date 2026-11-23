# Welcome and nudge email copy

These are the emails the launch team sends by hand or from a simple mail merge during week one. They are short on purpose: one idea, one action, one way to get help.

## Sending rules

- Send one-to-one. No shared `To:` list, no visible list of the cohort, no BCC blast that shows the list.
- Plain text. No tracking pixels and no link shorteners: both are a problem for privacy and for deliverability.
- From a person, not a brand: `{{sender_name}} <hello@{{domain}}>`, with `Reply-To` set to the support address.
- Spend ten seconds personalising the first line. A generic blast is the fastest way to lose a 50-person cohort.
- Every link must be opened from a clean browser profile before the wave starts. Replace `https://tutor.example.com` with the real host.
- No promise of AI, tutoring, chat, automatic grading, generated courses or a date for any of them.
- No price, no discount and no trial language: the pilot is free and has no SLA.
- Legally required lines (imprint, privacy link, unsubscribe where applicable) are pending the owner's answers in `OPEN_QUESTIONS.md`. Do not send wave 1 before the privacy policy and terms are live.

## Variables

| Variable | Value |
| --- | --- |
| `{{first_name}}` | Their name as they wrote it |
| `{{sender_name}}` | The person sending, not "the team" |
| `{{signup_url}}` | `https://tutor.example.com/signup` |
| `{{domain}}` | The public host, for example `tutor.example.com` |
| `{{support_email}}` | `support@{{domain}}`, monitored |
| `{{survey_url}}` | The week-one form |
| `{{wave}}` | 1, 2 or 3 |
| `{{archetype_line}}` | The one-line promise from `INVITE_AND_ONBOARDING.md`, section 4 |

## E1 - Invite (before they have an account)

Subject: `A place to try your course material - {{first_name}}`

> Hi {{first_name}},
>
> I am building a small course platform and I would like you to try it before anyone else. There are 50 people in this first group, and your experience is what decides what we fix next.
>
> {{archetype_line}}
>
> What it is: courses you can write, share privately, and work through with lessons and quizzes.
> What it is not, yet: an AI tutor. That part is switched off for this pilot, on purpose.
>
> Your link: {{signup_url}}
> It takes about two minutes to sign up, and there is a short set of questions after that. We ask for 20 minutes in the first day or two.
>
> If anything breaks or confuses you, reply to this email. A person reads it, usually the same day.
>
> The pilot is free, for adults (18+), and there is no uptime promise while we test. Privacy notice: [link]. Terms: [link].
>
> Thanks,
> {{sender_name}}

Notes: the two "what it is / is not" lines are the most important sentences in the email. They stop the "where is the AI?" reply before it happens.

## E2 - Verification nudge (30-60 minutes after sign-up, no verified email)

Subject: `Did the confirmation email arrive?`

> Hi {{first_name}},
>
> You signed up a little while ago but the address is not confirmed yet, so the account is not fully open.
>
> Check the inbox and the spam folder for a message from {{domain}}, and click the confirmation link. If it is not there after ten minutes, reply and I will sort it out by hand.
>
> {{signup_url}}
>
> {{sender_name}}

Notes: never ask them to forward the email, and never ask for the link or a code. If manual verification is allowed, the owner must say so; otherwise escalate as a P1 for that user.

## E3 - Welcome (after verification, day 0)

Subject: `You are in - here is the 20-minute version`

> Hi {{first_name}},
>
> You are in. The quickest way to see whether this is useful:
>
> 1. Answer the two questions on the start screen (pace, and how much guidance you want). You can skip them.
> 2. Open **Today** or **Courses** and pick something close to what you already teach or study.
> 3. Finish one lesson and take the quiz. That is the whole product in one sitting.
>
> {{signup_url}}
>
> If a menu item leads nowhere, that is us, not you: the pilot covers Today, Courses and Create. Tell me which link it was and I will log it.
>
> Reply with one sentence about what you expected to happen and what happened instead. That is the most useful thing you can send me this week.
>
> {{sender_name}}

## E4 - Day 2 nudge (verified, no enrolment)

Subject: `Stuck at the start?`

> Hi {{first_name}},
>
> You have an account but have not opened a course yet, which usually means one of three things: nothing looked relevant, the first screen was confusing, or the week got away from you.
>
> If it is the first two, tell me which, and I will point you at something or log the gap. If it is the third, here is the 20-minute path again: {{signup_url}}
>
> No follow-up after this one.
>
> {{sender_name}}

## E5 - Day 4 nudge (enrolled, no activity)

Subject: `One lesson, then tell me what broke`

> Hi {{first_name}},
>
> You are enrolled but have not finished a lesson yet. If something stopped you, I would rather hear it now than after launch.
>
> Reply with the lesson name and what happened. If nothing stopped you, one lesson is a fair test: {{signup_url}}
>
> {{sender_name}}

## E6 - Week-one ask (day 7)

Subject: `Six questions, five minutes`

> Hi {{first_name}},
>
> Week one is done and your answers decide what we fix next. Six questions, no account needed: {{survey_url}}
>
> If you would rather talk, reply with a 15-minute slot and I will call.
>
> One question here, if you only answer one: what did you expect the product to do that it did not do?
>
> {{sender_name}}

## What not to write

- "AI-powered", "personal tutor", "adaptive", "generates lessons", "grades automatically" - none of it is on in this pilot.
- "Beta" as an excuse for a broken link without saying which parts work.
- "We are almost done" or any date for the agent, the catalogue, or pricing.
- "Just reply if you have any questions" as the only support line; give the address and the hours.
- Screenshots that show another user's name, course or email.
