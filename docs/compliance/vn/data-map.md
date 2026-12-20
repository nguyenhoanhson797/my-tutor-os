# Personal data map (Bản đồ dữ liệu cá nhân)

Status: working draft for the operator and Vietnamese counsel. Not legal advice and not reviewed by counsel.
Scope: MyTutorOS at repo `1f6add51`, branch `nguyenhoanhson797/docs-vietnam-data-compliance`.
Operator: Nguyen Hoanh Son, Ho Chi Minh City, Viet Nam (`monolith/application/web/features/platform/legal/legal-shared.ts`).

Every table name and outbound call below was read from the code. Where a fact could not be read from the repo, it is marked **OPEN**.

## 0. How to read this map

- **Legal basis** uses the categories in Law 91/2025/QH15 Article 9 (consent) and Article 19 (processing without consent, including performance of an agreement and protection of legitimate rights). Article numbers for the Law come from the LexData English summary, which is unofficial; the Vietnamese text must be checked before filing. Article 17 of the Law covers transfer to another party. Where a row relies on Article 19, counsel must confirm the ground. See `dpia-draft.md` section 9.
- **Retention** is the value the code or the existing legal copy states. The "legal copy" column refers to `legal-content.ts`.
- **Country** means where the recipient or storage is. Today the hosted stack is Google Cloud `us-central1-c` (`LEGAL_HOSTING_REGION`), so every row marked "US" is outside Viet Nam.
- The desktop build (`desktop/src/config.js`) runs the same monolith on the user machine with `PLATFORM_PROFILE=local`. Those rows are marked "local".

## 1. Identity and account (Postgres)

| Table | Personal fields | Purpose | Legal basis | Retention | Recipient / country | Deletion path |
|---|---|---|---|---|---|---|
| `platform_users` | `email`, `display_name`, `password_hash`, `email_verified`, `is_operator`, `is_local_owner`, `created_at` | Account identity, sign-in | Consent at sign-up (Art. 9); performance of the account contract (Art. 19) | Life of account; tombstoned on delete (`email` set to `deleted-<id>@invalid.local`, `display_name` "Deleted account", `password_hash` "!deleted") | Stored in GCP US (cloud) or local PostgreSQL (desktop) | `reconcile_subject` (`platform/operations/service.py`) |
| `platform_tenants` | `name` (personal tenants carry the display name) | Workspace container | Performance (Art. 19) | Life of account; personal tenants removed with the account | GCP US / local | Partly via membership; **OPEN** whether a personal tenant row is always removed (see section 8) |
| `platform_memberships` | `user_id`, `tenant_id`, `role`, `revoked_at` | Who is in which workspace | Performance | Revoked on delete (`revoked_at` set) | GCP US / local | Revoked in `reconcile_subject` |
| `platform_sessions` | `token_digest` (SHA-256 of the cookie token), `csrf_token`, `user_id`, `expires_at` | Sign-in session (`mt_session` cookie) | Performance | 24 h (`create_session`, `hours=24`); revoked on delete | GCP US / local | Revoked (`AuthSession.revoked_at`) |
| `platform_identity_tokens` | `user_id`, `purpose`, `token_digest`, `expires_at`, `consumed_at` | Email verification and recovery | Performance | 30 min (`issue_identity_token`); deleted on account delete | GCP US / local | Deleted |
| `platform_external_identities` | `user_id`, `provider` (Google), `subject` (Google `sub`), `email_at_link` | Google sign-in link | Consent (Art. 9) when Google sign-in is enabled | Life of account; deleted on account delete | Google (OIDC issuer, US); stored GCP US | Deleted |
| `platform_signup_allowlist` | `email`, `note`, `added_by`, `consumed_user_id` | Invite-only gate | Performance and operator instruction | Row removed on account delete; invite row otherwise kept | GCP US / local | Deleted for the subject's address |

Notes:
- `platform_users.email` and `display_name` are the only directly identifying fields. The tombstone keeps foreign-key attribution (`organization` records) without identifying the person.
- Google sign-in claims read by the code are `sub`, `email`, `name`, `aud`, `iss`, `nonce` (`platform/identity/google.py`, lines 137-199). The `picture` claim is **not** read.

## 2. Learning records (Postgres)

| Table | Personal fields | Purpose | Legal basis | Retention | Recipient / country | Deletion path |
|---|---|---|---|---|---|---|
| `platform_learning_enrollments` | `learner_id`, `course_id`, `resume_lesson_id`, `completed_lesson_ids`, `progress_percent` | Course enrolment | Performance (Art. 19) | Life of enrolment; deleted with account | GCP US / local | `reconcile_subject` deletes by `learner_id` |
| `platform_learning_progress` | `enrollment_id` (cascade), `practice_state`, `completed_block_ids` | Lesson progress | Performance | Cascade from enrolment | GCP US / local | Cascade and `ENROLLMENT_CHILDREN` |
| `platform_learning_attempts` | `enrollment_id`, `response` (JSONB), `feedback`, `score` | Answers and grading | Performance | Cascade | GCP US / local | `ENROLLMENT_CHILDREN` |
| `platform_learning_notes` | `enrollment_id`, `content` (JSONB) | Private notes | Consent or performance (learner-authored) | Cascade | GCP US / local | `ENROLLMENT_CHILDREN` |
| `platform_learning_quizzes` | `learner_id`, `enrollment_id` (cascade), `questions`, `lesson_title` | Agent-generated quizzes | Performance; agent use (see row in section 6) | Cascade from enrolment | GCP US / local | Cascade from enrolment (**not** listed in `ENROLLMENT_CHILDREN`; see section 8) |
| `platform_learning_commands` | `actor_id`, `result` | Idempotent command log | Performance | **OPEN**: no retention rule found | GCP US / local | **OPEN** whether deleted with account |
| `platform_learning_activity` | `learner_id`, `enrollment_id`, `occurred_at` | Learning streak and activity | Performance | 120-day lookback used to compute streaks (`platform/learning/activity.py`, `LOOKBACK = 120 days`). No deletion rule for the rows themselves was found: **OPEN** | GCP US / local | `DIRECT` (`learner_id`) |
| `platform_goals`, `platform_learning_profiles`, `platform_learning_plans`, `platform_plan_commands` | `user_id`, `title`, `availability`, `preferences`, `schedule`, `result` | Planner | Consent (learner preferences) | Life of account | GCP US / local | `DIRECT` |
| `platform_learning_paths`, `platform_learning_path_items`, `platform_learning_path_follows` | `owner_id`, `title`, `description`, `note`, `user_id` | Learning paths | Consent (own content) | Personal paths deleted; org paths kept with tombstoned author | GCP US / local | `reconcile_subject` |
| `platform_mastery_evidence` | `user_id`, `enrollment_id`, `score`, `provenance` (JSONB) | Mastery evidence | Performance | Life of account | GCP US / local | `DIRECT` |
| `platform_funnel_events` | `user_id` (nullable), `visit_id` (client-generated), `screen`, `props` (JSONB, max 2 KB) | Page-level funnel events (`page_view` only) | **OPEN**: basis needs a decision. Not strictly necessary for the service; see section 8 | **OPEN**: no retention rule found in code | GCP US | `DIRECT` for `user_id` rows; anonymous rows remain |

## 3. Memory and tutor (Postgres)

| Table | Personal fields | Purpose | Legal basis | Retention | Recipient / country | Deletion path |
|---|---|---|---|---|---|---|
| `platform_memory_preferences` | `user_id`, `personalization`, `onboarding_state` | Personalisation switch | Consent (Art. 9) | Life of account | GCP US / local | `DIRECT` |
| `platform_memory_notes` | `user_id`, `enrollment_id`, `text` (max 2000), `sources` | Memory notes the tutor keeps | Consent (Art. 9); user can review and delete (legal copy, "The AI tutor") | Life of account | GCP US / local | `DIRECT` |
| `platform_memory_facts` | `user_id`, `category`, `text` (max 2000), `provenance` | Facts recalled into prompts | Consent (Art. 9) | Life of account | GCP US / local; **sent to a model provider when the agent is on** (see section 6) | `DIRECT` |
| `platform_memory_consolidations` | `user_id`, `day`, `usage`, `reason` | Daily consolidation job state | Performance | Life of account | GCP US / local | `DIRECT` |

## 4. Agent and tutor logs (Postgres)

These rows exist only when the agent is on, but the table is written only through the agent code path.

| Table | Personal fields | Purpose | Legal basis | Retention | Recipient / country | Deletion path |
|---|---|---|---|---|---|---|
| `platform_agent_tasks` | `user_id`, `tenant_id`, `inputs` (JSONB), `provenance` | Agent task inputs and outputs | Consent (agent switched on by the learner) | **OPEN**: task rows have no retention rule in code. The 7-day rule applies to `platform_agent_events` only | GCP US / local; prompt content goes to the model provider (section 6) | `TASK_CHILDREN` and `DIRECT` |
| `platform_agent_events` | `task_id`, `payload` (JSONB) | Agent event log | Performance | **7 days** (`platform/agent/events.py`, `RETENTION = timedelta(days=7)`), except each task's newest event | GCP US / local | Child of tasks |
| `platform_agent_conversations` | `user_id`, `tenant_id` | Conversation records | Consent | Life of account | GCP US / local | `DIRECT` |
| `platform_draft_proposals` | `task_id`, `user_id`, content | Draft proposals from the agent | Consent | Life of account | GCP US / local | `TASK_CHILDREN` and `RECONCILED` |
| `platform_agent_model_settings`, `platform_agent_policy_settings` | `user_id` (scope `user`), `provider`, `last4` of key | Member model choice and limits | Consent | Life of account | GCP US / local | Scope `user` rows deleted |
| `platform_provider_profiles`, `platform_provider_models` | `user_id`, `display_name`, sealed API key | BYOK provider profile (key sealed with `PLATFORM_AGENT_KEY_ENCRYPTION_KEY`) | Consent (member supplies own key) | Life of account | GCP US / local; key sent to the chosen provider | `RECONCILED` |
| `platform_agent_backend_prefs` | `user_id`, `display_name` | Own-account backend preference (desktop) | Consent | Life of account | local | `DIRECT` |
| `platform_agent_settings_audit` | `actor_id`, `provider` | Settings audit | Performance and security | Scope `user` rows erased with account; workspace rows kept | GCP US / local | `RECONCILED` |
| `platform_agent_workspace_skills` | `description`, `added_by` | Workspace skills | Operator instruction | Life of workspace | GCP US / local | **EXEMPT** (attribution through tombstone) |

## 5. Assets, jobs, courses, catalog and sharing (Postgres and object storage)

| Table or store | Personal fields | Purpose | Legal basis | Retention | Recipient / country | Deletion path |
|---|---|---|---|---|---|---|
| `platform_assets` (+ object storage) | `owner_id`, `filename`, `object_key`, `sha256`, file bytes | Uploaded files (up to 200 MB per account by default) | Consent (uploaded by user) | Life of asset; removed with account | GCP US (object storage) / local disk | `reconcile_subject` deletes objects |
| Staged uploads (`state/staged-objects.jsonl`) | `object_key`, `subject_id`, `staged_at` | Uploads not yet attached | Performance | **24 h** (`platform/operations/staging.py`, `timedelta(hours=24)`) | Object storage / local | Reconciler removes expired or ledger-listed keys |
| `platform_jobs` | `actor_id`, `payload` (JSONB), `result_ref` | Background jobs | Performance | Payload cleared on account delete | GCP US / local | `reconcile_subject` |
| `platform_package_results` (+ object storage) | `actor_id`, `object_key` | Export and import packages | Performance | Removed with account | GCP US (object storage) / local | `reconcile_subject` deletes objects |
| `platform_imported_asset_licenses` | `provenance` | Licence record for imported assets | Legal record | **OPEN**: retention | GCP US / local | **OPEN** |
| `platform_courses`, `platform_course_releases` | `owner_id`, `title`, `description`, `content` (JSONB) | Courses authored by a person | Consent (authored content) | Personal courses withdrawn on account delete (title "Withdrawn course") | GCP US / local | `reconcile_subject` |
| `platform_catalog_listings`, `platform_catalog_reviews` | `creator_id`, `reviewer_id`, `text`, `title`, `description` | Marketplace listings and reviews | Consent | Reviews deleted; listing removed with creator | GCP US (marketplace) | `reconcile_subject` |
| `platform_catalog_collections`, `platform_catalog_featured`, `platform_organization_profiles` | `created_by`, `display_name`, `description`, `website_url` | Operator-curated marketplace content | Operator instruction | Kept with tombstone | GCP US (marketplace) | **EXEMPT** (`RECONCILED` / `EXEMPT` lists) |
| `platform_course_grants`, `platform_course_invites` | `created_by`, `invited_email`, `token_digest`, `accepted_by` | Share links and invites | Consent | Revoked on account delete; invite row deleted | GCP US (marketplace) | `RECONCILED` |
| `platform_organization_invitations`, `platform_organization_group_members`, `platform_organization_assignments`, `platform_organization_library` | `email`, `user_id`, `learner_id`, `added_by`, `due_at` | Organisation membership and assignments | Consent and performance | Deleted for the subject; library kept with tombstone | GCP US / local | `RECONCILED` and `EXEMPT` |
| `platform_moderation_reports`, `platform_moderation_audit` | `reporter_id`, `actor_id`, `description`, `reason` | Moderation | Legitimate interest and security (Art. 19) | Report text cleared on account delete | GCP US | `RECONCILED` |
| `platform_outbox_events`, `platform_event_receipts` | `actor_id`, `payload`, `subject_id` | Event outbox | Performance | Payload cleared on account delete | GCP US / local | `RECONCILED` |
| `platform_notifications` | `user_id`, `title`, `body`, `ref` (JSONB) | In-app notices | Performance | **OPEN**: no retention rule | GCP US / local | `DIRECT` |
| `platform_ui_preferences` | `user_id`, `theme`, `language`, `response_language`, `code_block_*` | Shell preferences per account | Consent (Art. 9) | Life of account | GCP US / local | **Not in the deletion inventory** (see section 8) |
| `platform_instruction_dispositions` | `subject_id`, `reviewer_id`, `reviewed_at` | Quarantine state for withdrawn course content | Performance | **OPEN** | GCP US | **OPEN**; not in `RECONCILED` (see section 8) |

## 6. Outbound calls (every external recipient)

Each row names the code that makes the call. Countries are the hosting or processing location stated in the vendor's standard terms, and must be confirmed by the operator. **OPEN** where the vendor location cannot be confirmed from the repo.

| # | Recipient | Data sent | Trigger in code | Purpose | Legal basis | Country | Status today |
|---|---|---|---|---|---|---|---|
| 1 | Google Cloud (hosting, `us-central1-c`) | Everything in sections 1-6 | Always (cloud profile) | Hosting, PostgreSQL, Redis, object storage, compute | Performance; cross-border under Art. 20(1) | US | Active. Legal copy names it (`LEGAL_HOSTING_PROVIDER`) |
| 2 | Brevo SMTP (cloud: `PLATFORM_SMTP_HOST`, which the legal copy names as Brevo; desktop: the mail relay, row 13) | Recipient address, verification or recovery token, `base_url` | `platform/identity/email.py` (cloud SMTP path); `monolith/relay/relay/providers.py` (Brevo SMTP leg of the relay) | Verification, recovery, "already registered" mail | Performance (Art. 19) | Brevo (location **OPEN**; contract terms to confirm) | Active in cloud profile per legal copy; the SMTP host itself is set in `monolith/deploy/.env` and not read here |
| 3 | Cloudflare DNS and email routing | Domain records; no learner data in the normal path | DNS | Name resolution | Not personal data as such; listed for completeness | Global CDN; **OPEN** on data location | Active |
| 4 | Cloudflare Turnstile (`challenges.cloudflare.com/turnstile/v0/siteverify`) | Turnstile token, client IP (`remoteip`), server secret | `platform/challenge.py`, on sign-up when `PLATFORM_SIGNUP_CHALLENGE=turnstile` | Bot control at sign-up | Article 19 (protection of legitimate rights against infringement; the operator must prove it, see section 8); counsel to confirm | Global; **OPEN** | Active in cloud profile (`compose.managed.yaml` default `turnstile`) |
| 5 | Google OIDC (`accounts.google.com`, token endpoint) | Authorisation code, PKCE verifier, client secret; returns `sub`, `email`, `name` | `platform/identity/google.py` | Google sign-in | Consent (Art. 9) | US | Off only when `PLATFORM_GOOGLE_CLIENT_ID` and secret are unset. `compose.managed.yaml` requires both (`:?`), so that file cannot run without Google. `compose.prod.yaml` leaves them optional |
| 6 | LLM provider chosen by the member or operator (`PLATFORM_LLM_BASE_URL`; the provider catalogue in `platform/agent/provider_catalog.py` lists `api.openai.com`, `api.anthropic.com`, `generativelanguage.googleapis.com`) | Prompt text: learner messages, lesson content, `platform_memory_facts`, `platform_learning_*` context, retrieved notes | `platform/agent/provider.py`, `platform/agent/loop.py`, `platform/agent/adapters.py`, `platform/agent/gateway.py` | Agent and tutor replies | Consent (Art. 9); cross-border under Law 91 Art. 20(1) and Decree 356 Art. 17(1)(b)-(c) | US by default; **OPEN** per provider | **Off** in `compose.prod.yaml` (`PLATFORM_AGENT_ENABLED: "false"` literal). **On by default** in `compose.managed.yaml` (`${PLATFORM_AGENT_ENABLED:-true}`). Not verified which one a deployment uses |
| 7 | Groq transcription (`api.groq.com/openai/v1/audio/transcriptions`) | Audio of a learner's recording | `mytutoros/partners/transcription.py` (partner channel) | Speech to text | Consent | US | **OPEN**: whether this path is reachable in the hosted profile |
| 8 | arXiv (`arxiv.org/e-print/...`) and alphaXiv (`alphaxiv.org/abs/...`) | Identifiers only (paper IDs) | `mytutoros/tools/...research_tools.py`, `tex_downloader.py` (local tool) | Research tools | Not personal data (public IDs) | US / Global | Local tool; **OPEN** whether reachable in hosted profile |
| 9 | Zotero API (`api.zotero.org`) | User's Zotero key and queries | `mytutoros/tools/zotero_search.py` | Library search | Consent | US | Local tool; **OPEN** in hosted profile |
| 10 | Web search provider (`mytutoros/tools/web_search.py`; the provider is chosen at call time and the default was not verified) | Query text | `mytutoros/tools/web_search.py` | Web search tool | Consent | **OPEN** | Local tool; **OPEN** in hosted profile |
| 11 | Langfuse (`cloud.langfuse.com` default, `platform/agent/evals/langfuse_dataset.py`) | Eval datasets built from agent cases | Eval tooling only | Evaluation | Not in the product path; **OPEN** whether any learner data reaches it | US / EU | Eval only; **OPEN** |
| 12 | Desktop update feed (`https://github.com/nguyenhoanhson797/my-tutor-os-releases/releases/latest/download/`, `desktop/config/update.json`) | Update check; the request body was not read, and no learner data was found in it | Desktop update check (trigger **OPEN**) | Update notice | Not personal data as far as read | US (GitHub) | Active on the desktop build |
| 13 | Mail relay (`monolith/relay`, a separate service) | Same as row 2 | Registration and send | Signed mail relay for desktop installs | Performance | Hosting **OPEN** (see `docs/operations/MAIL_RELAY.md`; Fly.io, Cloud Run or Hetzner are options, not decided) | Active when the desktop ships `config/mail-relay.json` |
| 14 | ClamAV (internal service, `scan` network) | Uploaded file bytes | `platform/assets/scanner.py` on upload | Malware scan | Security (Art. 19) | Local to the same host | Active; outbound only for signature updates (`FRESHCLAM`) |

Rows 2 and 13 both describe mail. Row 13 is the relay that the desktop build uses; row 2 is the Brevo leg the relay uses. Both must appear in the cross-border dossier if the relay is hosted outside Viet Nam.

## 7. Local-only stores (desktop build)

| Store | Path (desktop home) | Personal data | Retention | Notes |
|---|---|---|---|---|
| Local PostgreSQL | `<home>/pgdata/` | Every table in sections 1-5 | Until the user deletes the account or the home | Created by `initdb` (`desktop/src/home.js`) |
| Deletion ledger | `<home>/state/deletion-ledger.jsonl` | `subject_id`, `deleted_at`, `stores` | At least 60 days (`LEDGER_MIN_DAYS = 30 + 30`) | Append-only; `platform/operations/ledger.py` |
| Staged-object register | `<home>/state/staged-objects.jsonl` | `object_key`, `subject_id`, `staged_at` | 24 h for the object | |
| Uploaded files | `<home>/assets/` | User files | Until deleted | `PLATFORM_ASSET_LOCAL_DIR` |
| Backups | `<home>/backups/` | Full DB dump | 30 days (the backup rule in `ledger.py`; the desktop backup job was not read) | `PLATFORM_BACKUP_ROOT`. **OPEN**: whether desktop backups are encrypted |
| Logs | `<home>/logs/*.log` | Service logs | **OPEN**: retention for `.log` files | `platform-*.jsonl` is the only pattern the retention helper manages (`operations/retention.py`) |
| Desktop settings | `userData/settings.json` | Settings | Until removed | `desktop/src/settings.js` |
| Secrets | `<home>/secrets/desktop-secrets.json` (encrypted) | Postgres password, signing key, agent key-encryption key | Until removed | Not personal data; listed because it protects personal data |
| Marketplace tokens | DPAPI vault (`desktop/src/marketplace-tokens.js`) | Access and refresh tokens | Until sign-out | Windows DPAPI |
| Mail stub | `<home>/state/mailpit.db` | Local test mail (desktop dev) | **OPEN** | Local only |

## 8. Gaps found while reading the code

These are facts the operator must decide or fix. They are not fixed in this pack (docs only).

1. **`platform_ui_preferences` is not in the deletion inventory.** It has `user_id` as primary key and no foreign key to `platform_users` (`platform/ui/models.py`, migration `0032_ui_preferences.py`). `reconcile_subject` does not delete it, so a deleted account keeps its theme and language row. Counsel should treat this as an erasure gap until fixed (deletion under Law 91 Article 14 as summarised by LexData; the 20-day deadline is in Decree 356 Article 5(4)).
2. **`platform_instruction_dispositions` is not handled by deletion.** It records quarantine state for withdrawn courses. Its retention is **OPEN**.
3. **`platform_organization_profiles` and `platform_course_audit` are not in the inventory.** Each carries `display_name` or `actor_id`. Their relation to the subject is **OPEN**.
4. **`platform_learning_commands` and `platform_funnel_events` have no retention rule.** The funnel table stores `visit_id` and page props for anonymous visitors, and nothing in the code bounds its life.
5. **`platform_agent_tasks` has no retention rule.** Only `platform_agent_events` (7 days) is pruned.
6. **The free and managed profiles can turn on the agent.** `compose.prod.yaml` hard-codes `PLATFORM_AGENT_ENABLED: "false"`. `compose.managed.yaml` uses `${PLATFORM_AGENT_ENABLED:-true}`, and `monolith/deploy/profiles/free.env.example` sets `false`. A deployment that uses the managed file without setting the variable turns the agent on. This must be fixed before any cloud use.
7. **`compose.managed.yaml` requires Google sign-in** (`PLATFORM_GOOGLE_CLIENT_ID:?Set ...`). `compose.prod.yaml` does not. The two files disagree about whether Google is a required recipient.
8. **Erasure timing.** `LifecycleCoordinator.delete` runs the suppression and the reconcile in the request (`platform/operations/service.py`, lines 179-184), so the code does not hold a deletion queue. The 60-day ledger and 30-day backup window are separate retention rules, stated in the legal copy and in `ledger.py`. Whether those windows are the right basis is a question for counsel.
9. **Logs.** The retention helper only manages `platform-*.jsonl` (`operations/retention.py`). No writer of that pattern was found in a search of `mytutoros/`. `monolith/deploy/Dockerfile.api` runs uvicorn with no explicit access-log flag. `monolith/deploy/Caddyfile` has no `log` directive; whether the deployed Caddy writes an access log is **OPEN**. The client IP appears in Turnstile's `remoteip` and in Redis rate-limit keys (`login-ip:<ip>`, `signup-ip:<ip>`, `platform/clientip.py`).
10. **Backups are encrypted with `age`** (`monolith/deploy/scripts/backup.sh`). The ledger and staged-object register are excluded from the backup on purpose. The backup contains every table, including ones the deletion inventory does not cover (gap 1). Counsel should confirm the 30-day backup retention is the right basis.
11. **Redis** stores rate-limit counters keyed on e-mail digests and IP addresses (`platform/ratelimit.py`, `identity/router.py` lines 240-423). `KEY_PREFIX = "mt:rl:"`. Redis is in the `core` network with no internet route (`monolith/deploy/compose.prod.yaml`); in the managed profile Redis is an external service (`PLATFORM_REDIS_URL`), so its location is **OPEN**.
12. **The age gate is not in the code.** `Signup` takes `email`, `password`, `display_name` and an optional challenge token (`identity/router.py`, lines 54-60). No date of birth, age or guardian field was found in the platform tree. The legal copy says "18 and over" (`legal-content.ts`, `AGE`). A `guardian` router exists in `mytutoros/api/routers/multi_user.py`, but it is not in the platform registry mounted by `platform/app.py` (lines 236-301). Whether the legacy app mounts it is **OPEN**.
13. **No stored consent record.** A search of `mytutoros/platform/` for `consent`, `terms_version`, `privacy_version` and `accepted_terms` returned no model or route. The sign-up checkbox (`web/features/platform/legal/SignupConsent.tsx`, `required`) is enforced in the browser only. Decree 356/2025 Article 6(2) requires the controller to store consent and to carry the burden of proving it.
14. **No withdrawal or objection route.** A search for `withdraw`, `restrict_processing` and `object_to` in the platform code found no endpoint. Law 91/2025 Article 10 (summarised by LexData) and Decree 356/2025 Article 5(2) require one. The account deletion route (`/account/delete`) is the only stop-processing path found.
15. **No request log for data subjects.** No table or workflow records a request, its 2-working-day acknowledgement or its deadline (Decree 356/2025 Article 5(1) requires "clear processes, procedures, and forms").
16. **Export omits two tables.** `export_postgres` (`platform/operations/service.py`) reads `DIRECT`, `ENROLLMENT_CHILDREN` and personal courses. It does not read `platform_learning_quizzes` (cascade-only) or `platform_ui_preferences`.

## 9. Sensitive data

Decree 356/2025/ND-CP Article 4 lists the sensitive categories. The product's data falls into them only in these places:

- **Article 4(1)(c)-(d) (private life; health status):** free-text notes, memory facts and agent prompts can contain anything the learner types. The product does not classify them. **OPEN** whether learner notes count as sensitive.
- **Article 4(1)(h) (position via positioning services):** not collected. No geolocation field was found.
- **Article 4(1)(i) (images of identity cards):** an uploaded file can be an identity-card image. Upload is not classified. **OPEN** whether a scan rule is needed.
- **Article 4(1)(m) (data required by law to be kept confidential):** none identified.

Any row in sections 2-5 that holds free text may contain sensitive data. Consent for sensitive data must state that the data is sensitive (Decree 356/2025 Article 6(4)).

## 10. Children

The product has no age field. Law 91/2025/QH15 Article 24 applies to children. The legal copy states "18 and over" with no check; the owner set 18 on 2026-12-20 (item 504 D4). Counsel may still raise it and must decide the verification method. See `notices-and-consent.md` section 4.

## 11. Open questions for counsel

See `dpia-draft.md` section 11 for the full list. The items that block this map are:

1. Which LLM provider, if any, a hosted deployment uses, and where that provider processes data.
2. Where Brevo and Cloudflare process data (contract terms, not code).
3. Whether the mail relay is hosted in Viet Nam or abroad.
4. Whether Article 24 (children) applies to learners under 18 and what verification method the product will use.
5. The legal basis for funnel events and the Turnstile IP.
