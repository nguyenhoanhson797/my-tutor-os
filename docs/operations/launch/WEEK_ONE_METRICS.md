# Week-one metrics

The purpose is to answer three questions every day: are people getting in, are they getting to something useful, and are they coming back. Everything below can be read from the existing schema, read-only, with no new instrumentation. Anything that would need code is listed at the end as a gap for the engineering lead.

## 1. Rules for reading numbers

- Use a read-only database role. Select aggregates only; never copy rows with emails into a document or a chat.
- Run at the same time each morning, after the previous day closes, and write the numbers into one row of the log. A number without a date is not a metric.
- Report counts and rates, not percentages rounded to look better. With 50 users, one person is 2%.
- Say "unknown" when a number cannot be trusted. A wrong number is worse than a gap.
- Never run these queries during an incident; the incident comes first.

The log has one line per day: invites sent, signed up, verified, onboarded, enrolled, first activity, day-2 return, day-7 return, open P1, open P2, top issue.

## 2. The funnel

Definitions, in order:

| Step | Definition | Source |
| --- | --- | --- |
| Invited | A personal invite email was sent to a person on the list | The private list, not the database |
| Signed up | A user row exists for an address on the list, not disabled or deleted | `users` |
| Verified | `users.email_verified` is true | `users` |
| Onboarded | The onboarding screen was answered or skipped, or a learning profile exists | `memory_preferences.onboarding_state` |
| Enrolled | At least one enrolment | `enrollments` |
| Activated | Enrolment plus at least one learning activity within 48 hours of the enrolment | `enrollments`, `learning_activity` |
| Returned day 2 | A learning activity on the second calendar day after activation | `learning_activity` |
| Returned day 7 | A learning activity on day 5-7 after activation | `learning_activity` |

For creators and leads, substitute the structural success from `INVITE_AND_ONBOARDING.md` section 5: a published release, or a second member in the organization workspace.

## 3. Targets for week one

| Metric | Target | Why this number | If it is below |
| --- | --- | --- | --- |
| Invite to sign-up | 80% | A personal invite to a 50-person list should convert well; lower means the email or the sender is the problem | Check subject lines and the spam rate before changing the product |
| Sign-up to verified | 70% | New domain, so some deliverability loss is expected | Pause the next wave and fix mail before it grows |
| Verified to activated | 60% | The product should carry most people once they are in | Look at the stuck list and the top confusion, not at new features |
| Activated to day-7 return | 40% | A course tool used once is a demo, not a habit | Ask the five most engaged users what would bring them back |
| Open P1 at any time | 0 | One P1 is a pause | Pause the wave |
| First response within target | 90% of tickets | Trust with 50 people is built in the inbox | Staff the inbox before the next wave |
| Sign-up or sign-in failure | under 3% of attempts | The auth surface is the front door | Treat as P1 if it is not a single user |

These are starting targets, not commitments. Adjust them once, after the Wave 1 numbers are in, and write down why.

## 4. Queries

Replace `:since` and `:until` with dates. All queries are read-only and aggregate. They assume the pilot list lives in a private table or a temporary list; where a query needs the list, it says so.

**Sign-ups and verification, per day**

```sql
select date_trunc('day', created_at)::date as day,
       count(*)                              as signups,
       count(*) filter (where email_verified) as verified
from users
where deleted_at is null
  and created_at >= :since and created_at < :until
group by 1
order by 1;
```

**The 50, by step** (uses a temporary table of the cohort's user ids, loaded from the private list; never store emails in the warehouse)

```sql
with cohort as (select id, created_at, email_verified, disabled, deleted_at from users where id in (select user_id from pilot_cohort))
select count(*)                                                          as invited_or_listed,
       count(*) filter (where deleted_at is null and not disabled)       as active_accounts,
       count(*) filter (where email_verified)                            as verified,
       count(*) filter (where id in (select learner_id from enrollments)) as enrolled
from cohort;
```

**Onboarding answered or skipped**

```sql
select coalesce(p.onboarding_state, 'not_answered') as state, count(*)
from users u
left join memory_preferences p on p.user_id = u.id
where u.deleted_at is null
group by 1
order by 2 desc;
```

**Activation within 48 hours**

```sql
select count(distinct e.learner_id) as activated
from enrollments e
join learning_activity a on a.enrollment_id = e.id
where a.occurred_at <= e.created_at + interval '48 hours';
```

**Stuck list** (ids only, then look each one up in the private list)

```sql
select u.id, u.created_at
from users u
where u.email_verified and u.deleted_at is null and not u.disabled
  and not exists (select 1 from enrollments e where e.learner_id = u.id)
  and u.created_at < now() - interval '48 hours';
```

```sql
select e.learner_id, min(e.created_at) as enrolled_at
from enrollments e
where not exists (select 1 from learning_activity a where a.enrollment_id = e.id)
  and e.created_at < now() - interval '72 hours'
group by 1;
```

**Return after activation**

```sql
with first_activity as (
  select learner_id, min(occurred_at) as first_at
  from learning_activity group by 1
)
select count(*) filter (where exists (
         select 1 from learning_activity a
         where a.learner_id = f.learner_id
           and a.occurred_at::date between (f.first_at + interval '1 day')::date
                                       and (f.first_at + interval '2 days')::date
       )) as returned_day_2,
       count(*) filter (where exists (
         select 1 from learning_activity a
         where a.learner_id = f.learner_id
           and a.occurred_at::date between (f.first_at + interval '5 days')::date
                                       and (f.first_at + interval '7 days')::date
       )) as returned_day_7,
       count(*) as activated_people
from first_activity f;
```

**Invites sent and accepted, where the product sent them**

```sql
select date_trunc('day', created_at)::date as day,
       count(*)                            as sent,
       count(*) filter (where accepted_at is not null) as accepted,
       count(*) filter (where revoked_at is not null or expires_at < now()) as lapsed
from course_invites
where created_at >= :since
group by 1 order by 1;
```

The same shape works for `organization_invitations`, and for share links through `course_grants` plus `share_link_redemptions`, if the owner uses them.

**Guardrails**

- HTTP 5xx rate: from the JSON access logs Caddy and the API already write. Count 5xx over total requests per hour.
- Sign-in and sign-up failures: `audit_events` where the action is an auth failure, plus the error log. Do not build a query that reads failed passwords.
- Latency: p95 from the access log; the single worker means a slow lesson load shows up here first.
- Disk: from the host check, not the database. Alarm at 75%, act at 85%.
- Backup: the last successful backup timestamp from the backup log, plus one restore rehearsal before wave 3.
- Spend: confirm daily that LLM spend is zero, because the agent is off. If it is not zero, that is a P1.

## 5. What the daily read looks like

Ten minutes, in this order:

1. Did anything page overnight? If yes, read the incident note, not the funnel.
2. Sign-ups and verifications for yesterday against invites sent.
3. The stuck list: how many, and did yesterday's nudges move anyone?
4. Open P1 and P2 counts, and the age of the oldest.
5. One sentence: what is the single biggest thing stopping people today?

That sentence is what goes to the engineering lead. Not the dashboard.

## 6. Decision rules

| Signal | Decision |
| --- | --- |
| Verification below 50% in a wave | Pause the next wave, fix mail deliverability, and consider manual verification for the rest of the wave |
| Any cross-tenant or data-loss report | Pause immediately, P1 to the engineering lead and owner |
| Activation below 40% after wave 1 | Do not send wave 2 on schedule; run five 15-minute calls first and change onboarding copy, not the product |
| Open P1 older than 4 hours | Escalate to the owner; the wave waits |
| Disk above 85% or a failed backup | Infra on-call before anything else |
| Day-7 return below 25% | The product is a demo for this cohort; the week-one review recommends a smaller, slower pilot, not a bigger one |

## 7. Metrics we cannot see yet

These need code, so they are raised with the engineering lead and not built here:

- A first-party event table for page-level drop-off (which screen people leave from).
- An invite or allowlist gate, so "invited" is a product fact rather than a private list.
- A feedback link inside the product, with a user id attached.
- Sign-in failure reasons broken down without storing credentials (counts by error code only).
- A global LLM spend ceiling and a daily spend report, needed before the agent is ever enabled.

Until they exist, the funnel above is the whole picture, and it is enough for 50 people.
