# Processing impact assessment (dự thảo Báo cáo đánh giá tác động xử lý dữ liệu cá nhân)

Status: **draft for the operator and Vietnamese counsel. Not reviewed or approved by counsel. Not filed with A05.**
Basis: Law 91/2025/QH15 (in force 1 Jan 2026) and Decree 356/2025/ND-CP (31 Dec 2025, in force with the Law).
Scope: MyTutorOS, repo `1f6add51`, branch `nguyenhoanhson797/docs-vietnam-data-compliance`.
Companion files: `data-map.md`, `ctia-decision.md`, `notices-and-consent.md`, `breach-runbook.md`.

## 0. How this draft maps to the Decree

Decree 356/2025/ND-CP Article 19(3) lists what the processing impact assessment report must contain. Each section below is tagged with the Article 19(3) item it answers:

| Section | Answers Article 19(3) | Dossier form |
|---|---|---|
| 1 Controller and contacts | (a), (b) | Form 10 |
| 2 Purposes and data types | (c) | Form 10 |
| 3 Consent and retention | (d) | Form 10 |
| 4 Security measures and standards | (dd) | Form 10 |
| 5 Compliance self-assessment | (e) | Form 10 |
| 6 Risks, impacts and measures | (g) | Form 10 |
| 7 Filing and update plan | Article 19(4), 20 | Form 02a/02b, Form 03a/03b |
| 8 Limits of this draft | (none) | - |
| 9 Legal basis | Law 91 Art. 9, 19 | - |
| 10 Children and sensitive data | Decree 356 Art. 4, 6(4) | - |
| 11 Open questions for counsel | - | - |

Article 19(2) requires three attachments: the Form 10 report, the processing contract (`contract or agreement on personal data processing`) and the internal policies. Section 7 lists which of these exist.

Article 19(1) requires the dossier to be prepared and kept **from the time processing starts**. Article 19(4) requires the one-original filing **within 60 days from the date processing starts**. The product has been processing personal data since accounts existed. The filing clock is a question for counsel (section 11, item 1).

## 1. Controller and contacts (Article 19(3)(a)-(b))

- **Controller:** Nguyen Hoanh Son, individual, Ho Chi Minh City, Viet Nam. Source: `legal-shared.ts` (`LEGAL_ENTITY_NAME`, `LEGAL_ENTITY_CITY`, `LEGAL_ENTITY_COUNTRY`).
- **Contact for data subjects:** `support@mytutoros.com` (`LEGAL_CONTACT_EMAIL`).
- **Personal data protection personnel:** **none designated.** Law 91/2025 Article 33(2) requires each organisation to designate a qualified data protection department or staff member, or to hire a provider. Decree 356/2025 Article 13(1) requires an official written decision. No such decision was found in the repo. Decree 356/2025 Article 15-16 cover the external provider route. Article 38 of the Law gives small enterprises and start-ups a five-year relief from Article 21, 22 and Article 33(2), but **the relief does not apply** to processors of sensitive data or to processing of 100,000 or more data subjects (Article 38, as summarised by LexData). Whether the individual operator counts as a "small enterprise" or "household business" is **OPEN** (section 11).
- **Processors and recipients:** see `data-map.md` section 6. Each recipient needs a processing agreement under Decree 356/2025 Article 18(2)(b) (cross-border) or Article 19(2)(b) (processing).

## 2. Purposes and data types (Article 19(3)(c))

### 2.1 Purposes

1. Account creation, sign-in and recovery (identity).
2. Delivering courses, lessons, practice and assessment (learning records).
3. Personalised study planning and mastery tracking (planner, memory, mastery).
4. Tutor and agent replies, when the agent is switched on (agent).
5. Marketplace listing, reviews, sharing and organisation features (catalogue).
6. Security, abuse prevention and rate limiting (Turnstile, rate-limit keys, audit).
7. Service operation: backups, logs, deletion records (operations).

### 2.2 Data types

Counts are from the table inventory in `data-map.md`. The platform defines 71 tables under `mytutoros/platform/`. Tables that hold personal data are listed in `data-map.md` sections 1-5.

- **Basic personal data** (Decree 356/2025 Article 3): name (`display_name`), e-mail (`email`), account digest and IP-linked rate-limit keys, usage and learning records, uploaded files, city-level address is **not** collected.
- **Sensitive personal data** (Decree 356/2025 Article 4): not designed as a field. It can appear in free text: learner notes, memory facts, agent prompts and uploaded files. Section 10 covers this.

### 2.3 Processing flow

Data flows as in `data-map.md`:
- **Cloud profile:** browser or desktop client, then Caddy (TLS), then the API, then PostgreSQL, Redis and object storage on Google Cloud `us-central1-c`. Outbound: SMTP, Turnstile, Google OIDC, and any model provider the agent is set to use.
- **Desktop profile:** the desktop client runs the same monolith on the user's machine (`PLATFORM_PROFILE=local`). Data stays in the desktop home (`data-map.md` section 7). The only outbound calls are the update check and, when shipped, the mail relay.

A diagram is an open item for the dossier (Form 10 requires a personal data flow diagram, Article 19(3)(c)). It is not produced here.

## 3. Consent and retention (Article 19(3)(d))

### 3.1 Consent

- The sign-up screen shows one required checkbox linking to `/terms` and `/privacy` (`SignupConsent.tsx`). The browser blocks submission until it is ticked. **There is no separate consent for each purpose, no record of the consent, and no record of the policy version.** Law 91/2025 Article 9 requires consent per purpose; Decree 356/2025 Article 6(2) requires storage of consent and proof on the controller.
- Google sign-in shows "By continuing with Google, you agree to our Terms" (`AuthPage.tsx`). This is not consent under Article 9 and must not be relied on as such.
- Withdrawal: the only route is account deletion. There is no request for a copy of the consent, no restriction, and no objection route. See `notices-and-consent.md`.

### 3.2 Retention

| Data | Rule in code or legal copy | Source |
|---|---|---|
| Account and learning records | While the account exists | `legal-content.ts` retention section |
| Sessions | 24 hours | `identity/service.py` `create_session` |
| Identity tokens (verification, recovery) | 30 minutes | `identity/service.py` `issue_identity_token` |
| Staged uploads not attached | 24 hours | `operations/staging.py` |
| Agent events | 7 days, except each task's newest event | `platform/agent/events.py` |
| Learning activity lookback | 120 days (streak calculation); row retention **OPEN** | `platform/learning/activity.py` |
| Deletion ledger | At least 60 days (`LEDGER_MIN_DAYS = 30 + 30`) | `operations/ledger.py` |
| Encrypted backups | 30 days | `monolith/deploy/scripts/backup.sh`, `BACKUP_RETENTION_DAYS` default 30 |
| Platform `.jsonl` logs | 30 days (only the `platform-*.jsonl` pattern is managed) | `operations/retention.py` |
| Rate-limit counters (Redis) | Window only (15 min for sign-in, 1 h for sign-up by IP) | `identity/router.py` lines 240-269 |
| Funnel events | **OPEN**: no rule in code | `platform/funnel/` |
| Agent task inputs | **OPEN**: no rule in code | `platform/agent/models.py` |

Decree 356/2025 Article 19(3)(d) requires the retention policy to be described. The rules above are not all enforced by code (`data-map.md` section 8).

## 4. Security measures and standards (Article 19(3)(dd))

Measured from the code and deploy config. Items marked **not verified** are claims the repo does not support.

| Measure | Evidence | Status |
|---|---|---|
| TLS in transit to the public API | `monolith/deploy/Caddyfile` (HSTS, `tls` automatic in production); `CADDY_TLS=` empty | Verified in config |
| Internal network isolation for database, Redis and object storage | `monolith/deploy/compose.prod.yaml`: `core` network `internal: true` | Verified in config; the managed profile uses external services instead |
| Passwords stored as hashes | `platform_users.password_hash`; `verify_password` | Verified in code (hash algorithm **not** read) |
| Session tokens stored as SHA-256 digests | `platform_sessions.token_digest`, `digest(token)` | Verified in code |
| Identity tokens stored as digests | `platform_identity_tokens.token_digest` | Verified in code |
| Provider keys sealed at rest | `PLATFORM_AGENT_KEY_ENCRYPTION_KEY`; "the vault fails closed" (`.env.example`) | Verified in config and comments |
| Google OIDC state and PKCE | `platform/identity/google.py`: `seal_state`, PKCE verifier, `nonce` check | Verified in code |
| Turnstile at sign-up | `platform/challenge.py`; `PLATFORM_SIGNUP_CHALLENGE` | Verified in code; off by default in `compose.prod.yaml` (`${PLATFORM_SIGNUP_CHALLENGE:-off}`) |
| Invite-only sign-up | `PLATFORM_SIGNUP_MODE` default `invite_only` in `compose.prod.yaml`; `identity/allowlist.py` | Verified in code and config |
| Rate limits on sign-in, sign-up, verification and recovery | `identity/router.py` `_enforce_limits`; `platform/ratelimit.py` with Redis fail-closed | Verified in code |
| Malware scan on upload | ClamAV `INSTREAM` (`platform/assets/scanner.py`) | Verified in code and config |
| Account deletion with a separate ledger | `operations/service.py` `LifecycleCoordinator.delete`; `operations/ledger.py` | Verified in code |
| Encryption at rest for PostgreSQL and object storage | **Not verified.** The deploy files do not configure disk or bucket encryption. The backup is `age`-encrypted (`monolith/deploy/scripts/backup.sh`) | **Not verified**; Decree 356/2025 Article 12(4) requires encryption at rest and in transit for personal data in cloud environments |
| Multi-factor authentication for operators | **Not present** in `platform/` (search for totp, mfa, passkey returned nothing) | **Gap**. Decree 356/2025 Article 9(3)(b) requires MFA for big-data processing (defined in Article 9(1)); whether this product is that processing is **OPEN** |
| Monitoring of access to personal data | **Not verified.** Decree 356/2025 Article 9(3)(d) requires it | **Gap** |
| Periodic security assessment | **Not verified** | **Gap**; Decree 356/2025 Article 12(3)(d) requires a yearly assessment by the cloud provider |
| Logging of personal data processing | Audit tables for agent settings, catalogue curation and moderation; no general processing log | Partial |

Standards named in the code: none beyond the cited ones. Decree 356/2025 Article 19(3)(dd) asks for the standards applied. **OPEN**: name the standards the operator adopts.

## 5. Compliance self-assessment (Article 19(3)(e))

This is the operator's own self-assessment from reading the code. It is not an audit.

| Requirement | Source | Self-assessed status |
|---|---|---|
| Consent per purpose, stored, provable | Law 91 Art. 9; Decree 356 Art. 6 | **Not met**: no consent record, no per-purpose consent |
| Consent for sensitive data states it is sensitive | Decree 356 Art. 6(4) | **Not met**: no notice |
| Withdrawal and restriction answered in 2 working days | Decree 356 Art. 5(2) | **Not met**: no route, no log |
| Access and correction answered in 2 working days; completed in 10 days | Decree 356 Art. 5(3) | **Partly met**: export exists (`POST /account/export`), no request log, no correction route for every field **OPEN** |
| Deletion answered in 2 working days; completed in 20 days | Decree 356 Art. 5(4) | **Partly met**: deletion is immediate in the request; no request log for the 2-day response |
| Cross-border transfer dossier filed | Law 91 Art. 20; Decree 356 Art. 18 | **Not met**: see `ctia-decision.md` |
| DPIA filed | Law 91 Art. 21; Decree 356 Art. 19 | **Not met**: this draft is not filed |
| Breach notified to A05 within 72 hours | Law 91 Art. 23; Decree 356 Art. 28, 29 | **Not tested**: see `breach-runbook.md` |
| Data protection personnel designated | Law 91 Art. 33(2); Decree 356 Art. 13 | **Not met**: no written decision |
| Processing agreements with each processor | Law 91 Art. 37; Decree 356 Art. 12, 18 | **Not verified**: none found in the repo |
| Retention of ledger and backups | Legal copy; `ledger.py` | Met in code; deletion of backups depends on the 30-day cycle |
| Children and age | Law 91 Art. 24 | **Not met**: no age field, no guardian consent |

## 6. Risks, impacts and measures (Article 19(3)(g))

Scale: likelihood (L) and impact (I) are each Low, Medium or High, as the operator judges. They are not a legal rating.

| # | Risk | Source | L | I | Measure now | Measure needed before filing |
|---|---|---|---|---|---|---|
| R1 | Learner notes, memory facts or agent prompts include sensitive data (health, private life), and reach a model provider outside Viet Nam | `data-map.md` sections 3, 4, 6 | M | H | Agent is off in `compose.prod.yaml`; legal copy says so | Decide per provider; add a notice that the data is sensitive; do not turn the agent on in a cross-border profile without the dossier |
| R2 | The agent is switched on in the managed profile by default | `compose.managed.yaml` line 62: `${PLATFORM_AGENT_ENABLED:-true}` | M | H | None in the code | Change the default to `false` or require an explicit opt-in before any cloud deploy |
| R3 | Google sign-in is required by the managed profile, which makes Google a recipient for every account in that profile | `compose.managed.yaml` line 75 | M | M | Google sign-in is optional in `compose.prod.yaml` | Decide the profile; keep the recipient list accurate in the dossier |
| R4 | Deleted account keeps theme and language preferences | `platform_ui_preferences` not in inventory (`data-map.md` section 8.1) | H | L | None | Add the table to `reconcile_subject` and to a test |
| R5 | Export omits quizzes and preferences, so the copy is incomplete | `export_postgres` (`data-map.md` section 8.16) | M | M | None | Add both tables to the export |
| R6 | No record of consent or of the policy version a person accepted | Section 3.1 | H | H | None | Add a consent record (purpose, version, time, method) before sign-up is open |
| R7 | No route or log for withdrawal, objection and restriction | Section 5 | H | H | Deletion is the only route | Build the route and the request log before sign-up is open |
| R8 | Operator account has no second factor | `platform/` search | M | H | Passwords are hashed; sessions are digests | Add TOTP or passkey for operators; record the decision. Decree 356/2025 Article 9(3)(b) makes MFA mandatory only for big-data processing as defined in Article 9(1); whether the product falls within that definition is **OPEN** |
| R9 | Breach is not detected or notified in 72 hours | `breach-runbook.md` | M | H | No detection or alerting found in the repo | Set the runbook owner and the alert source |
| R10 | Backups keep deleted records for up to 30 days | `backup.sh`, legal copy | H | L | The legal copy discloses this | Keep the disclosure; counsel to confirm the basis |
| R11 | Logs hold IPs and e-mail digests with no stated expiry for unmanaged files | `operations/retention.py` (only `platform-*.jsonl`) | M | M | Redis rate-limit keys expire | Name the log files and set a retention for each |
| R12 | Cross-border transfer without a dossier | Law 91 Art. 20 (dossier duty, per LexData); Decree 356 Art. 18 | H | H | None | See `ctia-decision.md`: remove the trigger or file the dossier |
| R13 | Operator is the only staff member and holds all access | Section 1 | H | M | None | Document the access and the protection role; see section 11 |
| R14 | Children under 18 may sign up | Section 10 | M | H | Legal copy says 18 and over; no check | Decide the verification; see `notices-and-consent.md` |
| R15 | Desktop backups are not encrypted by the desktop code | `data-map.md` section 7 | M | M | **OPEN** | Verify and encrypt, or disclose |
| R16 | Encryption at rest not verified for the cloud database and object storage | Section 4 | M | H | Not configured in the repo | Verify with the provider; record it |

## 7. Filing and update plan

### 7.1 Filing

- **Form 10** (DPIA report, Article 19(3)) and **Form 02a/02b** (filing, Article 19(4)) are not prepared. The forms are in the Decree's appendix and were not read here.
- **Filing route:** online, in person or by post to the specialised agency (the A05 Department) within 60 days from the date processing started (Article 19(4)). Article 19(5): A05 decides within 15 days. Article 19(6): a deficient dossier is returned with 30 days to complete.
- **Attachments:** Form 10 report; the processing contract or agreement for each processor (Article 19(2)(b)); the internal policies, procedures and forms (Article 19(2)(c)).

### 7.2 Update

- Update every 6 months when a purpose or a recipient changes (Article 20(1)).
- Update within 10 days when the controller reorganises, ceases operations or changes the protection provider, or starts or changes a registered business line (Article 20(2)).
- Update through Form 03a/03b (Article 20(3)).

## 8. Limits of this draft

1. It is based on the repo at `1f6add51`. Production settings, the real `monolith/deploy/.env` and the live cloud state were not read, and they must not be read into this file (AGENTS.md: never print values from `platform.env`).
2. Vendor terms (Google, Brevo, Cloudflare, the model provider) were not read. Vendor locations are marked **OPEN**.
3. No penetration test, vulnerability scan or audit was run.
4. The statute text is partly from secondary sources (LexData, Luat Vietnam). The article numbers for Law 91/2025 are from LexData's unofficial English summary and must be checked against the Vietnamese text.
5. This draft does not decide the legal basis for any processing. It states the basis the code and the legal copy suggest.

## 9. Legal basis (summary)

| Processing | Basis to confirm | Law 91/2025 | Decree 356/2025 |
|---|---|---|---|
| Account and sign-in | Consent at sign-up (Art. 9); performance of the account (Art. 19) | Art. 9, 19 | Art. 6 |
| Learning records and planner | Consent (learner preferences); performance (Art. 19) | Art. 9, 19 | Art. 6 |
| Tutor and memory | Consent (Art. 9), with a notice about automated processing | Art. 9 | Art. 10 (AI notice, opt-out) |
| Google sign-in | Consent (Art. 9) | Art. 9 | Art. 6 |
| Turnstile and rate limits | Art. 19 (protection of legitimate rights against infringement); operator to prove it | Art. 19 | - |
| Breach and security logs | Art. 19 (security), limited to content-free logs | Art. 19 | Art. 9 |
| Cross-border transfers | Art. 20 dossier; contract under Decree 356 Art. 18(2)(b) | Art. 20 | Art. 17, 18 |

Decree 356/2025 Article 10 (AI notice and opt-out) is cited from the Decree text read in the English translation. Counsel should still check the Vietnamese numbering. See section 11.

## 10. Children and sensitive data

- **Children:** Law 91/2025 Article 24 requires the legal representative to exercise the child's rights. Publishing a child's private life needs the child's consent (age 7 and over) and the representative's. The product has no age field, no guardian consent and no check. Legal copy says "18 and over" (owner decision, 2026-12-20). The operator must decide the verification method. See `notices-and-consent.md` section 4.
- **Sensitive data:** Decree 356/2025 Article 4 lists the categories. Free text in notes, memory and agent prompts can contain them. The product does not classify data. Consent for sensitive data must say so (Article 6(4)).

## 11. Open questions for counsel

1. **Filing clock.** Article 19(4) runs 60 days from the date processing starts. Processing started before 1 Jan 2026 for some services? Does the Decree 13/2023 transitional rule in Law 91 Article 39 cover this operator's existing dossier, if any? Is there one?
2. **Small-business relief.** Is the operator a "small enterprise" or "household business" under Law 91 Article 38, and does the relief apply given that the product processes learner data and may hold more than 100,000 records in future?
3. **Designated protection personnel.** Must the individual operator designate a qualified person or hire a provider under Law 91 Article 33(2) and Decree 356 Article 13-16? Is a contract with an external provider enough?
4. **Form 10 and Form 02a/02b.** Confirm the form numbers and content in the Decree appendix (the English translation was not read in full).
5. **Article numbers.** The English translation of Decree 356/2025 read here was cut off after Article 15 in the fetched text and was then read from a second search result to Article 29. Article 33 for protection personnel comes from LexData's summary of the Law. Confirm each cited article in the Vietnamese text.
6. **Learner free text.** Does the operator treat learner notes, memory and agent prompts as sensitive data? If yes, what consent wording applies?
7. **Children.** Does the product target users under 18? If yes, which verification method applies under Law 91 Article 24?
8. **Operator second factor.** Is a second factor for operator accounts a legal requirement, or a control the operator chooses?
9. **Vendors.** Are the processing agreements with Google, Brevo, Cloudflare and the model provider sufficient under Decree 356 Article 12 and 18? Do they meet the contract content in Decree 356 Article 7 (for transfers under Law Article 17(1) points a, c and d)?
9. **Conditional citations.** Decree 356/2025 Article 10 (AI notice and opt-out) and Article 7 (contract content) were read in the Decree text; Law 91 Article 24 and 33(2) were read only in LexData's unofficial summary. Confirm the Vietnamese numbering. Article 7 of the Decree applies to transfers under Law Article 17(1) points a, c and d, not to every transfer.
10. **Breach roles.** Does the operator need a named incident owner distinct from the controller?
