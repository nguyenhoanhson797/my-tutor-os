# Open questions for the owner

Each item needs an answer from the owner. The "default if unanswered" column is what the plan assumes, so work does not stop; the date is when the default takes effect.

| # | Question | Blocks | Default if unanswered by 2026-11-30 |
| --- | --- | --- | --- |
| 1 | Adults only, or may minors join? | Invite copy, age statement, consent, safeguarding | Adults 18+ only, stated in every invite |
| 2 | Are any users in the EU or UK? Is GDPR in scope? | Privacy policy, data location, retention, deletion promise, DPA with the LLM provider | Treat every user as EU/UK: publish a privacy policy and terms before wave 1, keep the agent off, delete on request |
| 3 | Where does the 50-person list come from, and who sends the invites? | Wave 1 date and the whole funnel | Launch lead drafts, owner sends from their own address |
| 4 | Which address is the support inbox, and who monitors it during each wave? | Support triage, email Reply-To, response targets | `support@` on the pilot domain, owner monitors on wave days |
| 5 | Unlisted sign-up URL, or wait for an allowlist? | Whether wave 1 can start | Unlisted URL, with daily checks of new accounts against the list |
| 6 | Which email provider and from-domain, and are SPF, DKIM and DMARC set before wave 1? | Verification mail, all launch email, deliverability | Do not start wave 1 until a test message reaches Gmail and Outlook inboxes |
| 7 | Will the privacy policy, terms and AGPL source offer be live before wave 1? | Legal exposure on the first invite; EU users | Blocking. No invites until the pages exist |
| 8 | Where do form answers and ticket notes live, and for how long? | Feedback intake, consent text | Private sheet owned by launch lead, deleted 90 days after the last wave |
| 9 | Who may be quoted in public notes, and with what consent? | Case studies, any external post | No quotes, no names, no screenshots outside the team |
| 10 | What is the monthly budget ceiling, and who watches spend? | Agent stays off; hosting and email costs only | Agent stays off; owner approves anything above the hosting estimate |
| 11 | Is there a phone or chat escalation for P1 outside 09:00-17:00? | Incident response at night and weekends | Email only; the infra on-call checks the pager |
| 12 | Is the pilot free with no SLA, and is that acceptable to say in writing? | Invite and welcome copy | Free, no SLA, said plainly in the invite |
| 13 | Should the "AI tutor is off" be stated in the invite, or only answered when asked? | Expectation setting; refund or disappointment risk | Stated in the invite, in one line |
| 14 | Who may see the metrics log? | Reporting lines and privacy | Launch lead, engineering lead and owner only |
| 15 | What happens to a user's data when the pilot ends? | Retention promise, deletion procedure | Keep accounts for 30 days after the pilot, then delete on request and announce a date |

## Notes on the two that matter most

**Adults only (1).** The product has no age gate, no parental consent flow and no way to verify an age. If any user is under 18, the platform needs a consent path, a different privacy notice and a different tone in every email. At 50 users, the cheapest correct answer is to invite adults only and say so. Changing this later means code, not copy.

**EU and GDPR (2).** Three things follow from "yes, EU users":

- A privacy policy that names the controller, the purpose, the legal basis, the retention period, the processors (hosting, email, and the LLM provider if it is ever enabled) and how to request deletion.
- A data location decision. A Hetzner VM in a German or Finnish region keeps personal data in the EU; the backup bucket must match.
- A written position on the model provider. With the agent off, no course or personal content leaves the server for a model. That is a strong, simple statement for the first 50 users, and it is worth keeping the agent off until the provider's data terms are reviewed.

If the answer is "no EU users", say so explicitly and keep the same policy anyway: the cost is low and it removes a decision from every future wave.

## Decisions that are already made

These do not need an owner answer; they are recorded so the plan is readable on its own.

- Agent and AI tutor off for launch.
- One Hetzner 16 GB VM with Docker Compose.
- 50 users, three waves, invited one-to-one.
- No public catalogue, no pricing and no self-serve sign-up link.
- English only.
