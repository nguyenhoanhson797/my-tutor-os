# Cross-border transfer decision (quyết định về chuyển dữ liệu cá nhân ra nước ngoài)

Status: **operator's working decision for counsel review. Not reviewed or approved by Vietnamese counsel.** It states what the repo and the operator's brief show, and what would have to change. It is not legal advice.
Date of analysis: 7 Dec 2026. Repo: `1f6add51`, branch `nguyenhoanhson797/docs-vietnam-data-compliance`.
Companion files: `data-map.md` (every flow named here is listed there with its call site), `dpia-draft.md`.

## 1. Decision

**A cross-border transfer dossier is needed today.** On the hosted stack as it is, personal data is stored on servers in Google Cloud `us-central1-c`, and personal data is sent to Brevo, Cloudflare Turnstile and Google. Each of these is a trigger under Law 91/2025/QH15 Article 20(1) and Decree 356/2025/ND-CP Article 17(1).

The dossier is not avoidable by being free, invite-only or pilot-sized. None of the Decree 356 Article 17(3) exemptions fits this product (section 4).

The dossier **is not needed** only if every trigger in section 5 is removed **and** the removal is verified. Until then, treat it as needed.

Two facts need counsel first: when the first cross-border transfer happened (section 6, item 1), and whether the product falls under the personal-data-processing service licence (section 7).

## 2. What makes a transfer "cross-border"

Law 91/2025 Article 20(1) lists three cases (English summary by LexData; article numbers to be confirmed in the Vietnamese text). Decree 356/2025 Article 17(1) repeats them in more detail:

| Case | Decree 356 Art. 17(1) | What it covers |
|---|---|---|
| (a) storage | Personal data collected and stored in Viet Nam moved to "server systems located outside the territory" or to "cloud computing services of foreign service providers" | Database, object storage, Redis, backups, logs, any server abroad |
| (b) transfer to a recipient abroad | Transfer from an organisation or individual in Viet Nam to a recipient "located abroad" | Any API, SMTP or identity provider outside Viet Nam that receives personal data |
| (c) processing on a foreign platform | Personal data collected in Viet Nam "transferred to platforms located outside" for further processing | AI model APIs, analytics, SaaS tools that process the data |

The test is where the data is **collected and stored**, not where the learner lives. Learners in Viet Nam whose data is kept on a foreign server trigger case (a).

## 3. Trigger map for this product

Each row is a flow from `data-map.md` section 6 (outbound calls) and sections 1-5 (storage). "Trigger" means the case in section 2 that the flow meets.

| # | Flow | Personal data | Destination | Trigger | Status today |
|---|---|---|---|---|---|
| T1 | PostgreSQL, Redis, object storage, staged uploads, `platform_*` tables | Every account, learning, memory and asset record | Google Cloud `us-central1-c` (`LEGAL_HOSTING_REGION`) | (a) | **Triggered.** Legal copy says this openly (`legal-content.ts`, "Where it lives") |
| T2 | Encrypted backups | Full PostgreSQL dump and object-storage tar, `age`-encrypted | `BACKUP_RCLONE_REMOTE`; the remote is set in `monolith/deploy/.env`, not in the repo | (a) if the remote is abroad | **OPEN**: remote location not verified |
| T3 | Transactional mail (verification, recovery) | Recipient address, single-use token | Brevo SMTP (`smtp-relay.brevo.com`, named in legal copy); cloud SMTP host set in `monolith/deploy/.env` | (b) | **Triggered** in the cloud profile |
| T4 | Mail relay for desktop installs | Recipient address, token, `base_url` | Relay host (Fly.io, Cloud Run or Hetzner per `docs/operations/MAIL_RELAY.md`; **none chosen**), then Brevo | (a) or (b) | **Triggered** whenever a desktop ships `config/mail-relay.json`, and the relay host is abroad under every option in the doc |
| T5 | Cloudflare Turnstile at sign-up | Turnstile token, client IP (`remoteip`), server secret | `challenges.cloudflare.com` (`platform/challenge.py`) | (b) | **Triggered** when `PLATFORM_SIGNUP_CHALLENGE=turnstile`, which is the default in `compose.managed.yaml` and in the free profile |
| T6 | Google sign-in | Authorisation code, PKCE verifier; receives `sub`, `email`, `name` | `accounts.google.com` (`platform/identity/google.py`) | (b) | **Triggered** when the Google client is configured. Required in `compose.managed.yaml` (`:?`) |
| T7 | Model provider (agent) | Prompts: learner messages, memory facts, lesson content | Provider named by `PLATFORM_LLM_BASE_URL` (catalogue lists OpenAI, Anthropic, Google) | (b) and (c) | **Off** in `compose.prod.yaml` (literal `"false"`). **On** by default in `compose.managed.yaml` (`${PLATFORM_AGENT_ENABLED:-true}`) and in the desktop build (`desktop/src/config.js`, `PLATFORM_AGENT_ENABLED: "true"`) |
| T8 | Desktop update check | No personal data in the request as read | GitHub Releases | none | Not a trigger on the facts read. Request body not verified |
| T9 | Cloudflare DNS | Domain records only | Cloudflare | none on the facts read | Not a trigger by itself. Recorded because the operator's brief lists it |
| T10 | Let's Encrypt (Caddy ACME) | Domain name | Let's Encrypt | none | Not a trigger. Personal data not sent |
| T11 | Langfuse eval tooling | Eval datasets | `cloud.langfuse.com` default | (b) if learner data is included | **OPEN**: eval-only path, not in the product request path |
| T12 | Groq transcription (partner channel) | Audio | `api.groq.com` (`mytutoros/partners/transcription.py`) | (b) | **OPEN**: reachability in the hosted profile not verified |

### 3.1 Desktop build

The desktop build keeps the database on the user's machine (`desktop/src/home.js`, `pgdata/`). The desktop is not a transfer by itself. Three things can make it one:

1. **The mail relay (T4).** Verification mail for desktop installs goes through the relay and Brevo.
2. **The agent (T7).** The desktop config sets `PLATFORM_AGENT_ENABLED: "true"`. When the learner configures a foreign model provider, the prompt leaves the machine. Whether the operator or the learner is the controller of that disclosure is **OPEN** for counsel.
3. **Backups** (T2) if the desktop's backup target is abroad. Not verified.

## 4. Exemptions checked

Decree 356/2025 Article 17(3) lists the cases that do not need the dossier. Checked one by one:

| Exemption (Art. 17(3)) | Fits this product? | Reason |
|---|---|---|
| (a) journalism and communication under the law | No | Not the purpose of the product |
| (b) data already publicly disclosed under the law | No | Learner data is private |
| (c) emergency to protect life, health or property | No | No emergency transfer in the product |
| (d) cross-border HR management under labour rules | No | No employees; the operator is a sole proprietor |
| (dd) contracts or procedures for cross-border transport, logistics, remittance, payment, hotel, visa or scholarship | **Not for now** | No payments in the pilot. If payments are added, the exemption covers only the payment step, and counsel must confirm it |

Law 91/2025 Article 20 also lists exemptions (state agencies; an organisation storing its own employees' data on a cloud service; a data subject sending their own data abroad; other cases set by the Government). The learner-data stack fits none of them, as the operator is not a state agency and has no employees on the platform. The "data subject sends own data" case does not cover the operator's own storage.

## 5. What removes the dossier requirement

The removal has to cover every trigger that applies. Removing only the items named in the brief is not enough. The table below gives the exact removal for each trigger.

| Trigger | Exact removal | Covers the brief's item? |
|---|---|---|
| T1 storage on GCP | Move PostgreSQL, Redis, object storage, staged uploads and logs to servers in Viet Nam, on a Vietnamese VPS whose hardware is in Viet Nam. Delete the GCP copies after the move and after a verified restore. | Brief: "Vietnamese VPS". Yes, provided the VPS is physically in Viet Nam. A VPS "in Viet Nam" must be confirmed in writing by the provider, not assumed |
| T2 backups | The backup remote must be in Viet Nam. The `age` key is held by the operator; the remote holds encrypted data only, but encrypted data is still personal data (Decree 356 Art. 12(4) in the cloud context, and Law 91 treats encrypted data as personal data per LexData summary). | Not in the brief. Add |
| T3 mail | Use a mail provider whose sending infrastructure is in Viet Nam, or send from the Vietnamese VPS with a Vietnamese mail service. Replace the Brevo SMTP host. | Brief: "Vietnamese mail". Yes, if the provider is verified to be in Viet Nam |
| T4 mail relay | Host the relay in Viet Nam, with the same Vietnamese mail provider as T3. Do not use Fly.io, Cloud Run or Hetzner (the three options in `MAIL_RELAY.md`). | Not in the brief. Add |
| T5 Turnstile | **Either** set `PLATFORM_SIGNUP_CHALLENGE=off` **and** rely on invite-only sign-up (`PLATFORM_SIGNUP_MODE=invite_only`), **or** replace Turnstile with a challenge hosted in Viet Nam. Turnstile sends the client IP abroad, so DNS changes alone do not remove it. | Not in the brief. Add. Note that `compose.managed.yaml` and the free profile default to `turnstile` |
| T6 Google sign-in | Leave `PLATFORM_GOOGLE_CLIENT_ID` and `PLATFORM_GOOGLE_CLIENT_SECRET` unset. Do **not** use `compose.managed.yaml` unless it is changed, because it requires both (`:?` syntax). | Brief: "Google sign-in off". Yes, with the compose-file caveat |
| T7 agent | Set `PLATFORM_AGENT_ENABLED=false` in every cloud profile. Change `compose.managed.yaml` so the default is `false`. In the desktop build, set the agent to off by default, or make a remote provider a visible, learner-initiated choice with its own notice. | Brief: "agent off". Yes, plus the compose-file default and the desktop default, which the brief does not mention |
| T8 update check | None needed on the facts read | - |
| T9 Cloudflare DNS | Not a trigger on the facts read. Moving DNS to Viet Nam is optional. | Brief: "Vietnamese DNS". Helpful but **does not by itself remove a trigger**. Record it as a decision, not as the removal |
| T10 Let's Encrypt | None. No personal data is sent | - |
| T11 Langfuse | Keep eval datasets free of learner data, or disable the eval exporter | Not in the brief |
| T12 Groq | Confirm the partner transcription path is not reachable in the hosted profile, or remove it | Not in the brief |

### 5.1 Removal checklist

A removal counts only when each item is checked with evidence, not by intention:

- [ ] Vietnamese VPS provider confirms in writing that the server is physically in Viet Nam, and names the data centre.
- [ ] `monolith/deploy/.env` in the production VPS points to Vietnamese endpoints only. Check with a list of hostnames, not with values (`AGENTS.md`: never print values from `platform.env`).
- [ ] Backup remote is in Viet Nam, confirmed in writing by the provider.
- [ ] Mail provider and relay host are in Viet Nam, confirmed in writing.
- [ ] Turnstile is off, or replaced by a Vietnamese challenge.
- [ ] Google OIDC variables are unset, and `compose.managed.yaml` is not used in production.
- [ ] `PLATFORM_AGENT_ENABLED=false` in every cloud profile, and the default in `compose.managed.yaml` is `false`.
- [ ] Desktop agent default is off, or the foreign provider choice is learner-initiated with its own notice.
- [ ] GCP copies deleted after a restore from the Vietnamese backup has been tested. Keep the deletion record in the ledger.
- [ ] A network egress check shows no connections from the production host to any foreign personal-data endpoint for one full week.

## 6. If the dossier is needed: deadlines and content

### 6.1 Deadlines

1. **Start date.** The 60-day clock runs from "the date of conducting the cross-border transfer" (Decree 356 Art. 18, filing paragraph, English translation read in the 31 Dec 2025 text). The date of the first foreign storage is not in the repo. **OPEN**: find it from GCP logs, the first deployment date and the first account created on the GCP stack.
2. **Filing.** One original set, online, in person or by post, with Form 01a/01b (Art. 18). A05 decides within 15 days (Art. 18(5)). If A05 finds the dossier incomplete, it requests completion within 30 days (Art. 18(6)). Failure to complete may lead to sanctions (Art. 18(6)).
3. **Updates.** Update every 6 months when a purpose or recipient changes (Art. 20(1)). Update within 10 days when the protection service provider changes, or the controller starts or changes a registered business line (Art. 20(2)). Update on Form 03a/03b (Art. 20(3)).

### 6.2 Content

Form 09 report (Art. 18(3)), with these headings, each linked to `data-map.md`:

- (a) parties: transferor (the operator), recipient (each provider in section 3), processors.
- (b) contacts of the protection department or personnel (none designated today; see `dpia-draft.md` section 1).
- (c) purpose, data types, activities, data-flow diagram.
- (d) consent and retention policy (see `notices-and-consent.md`).
- (e) system diagram of storage and processing after receipt.
- (f) procedures for onward transfer by the recipient.
- (g) self-assessment of compliance (see `dpia-draft.md` section 5).
- (h) assessment of the recipient's protection level and the risks, with mitigations.

Attachments (Art. 18(2)): (b) the transfer contract or binding document with each recipient; (c) policies, processes, forms.

## 7. Licence question (not settled)

Decree 356/2025 Article 21 lists "personal data processing services". The list includes online collection through websites and applications (item 3), educational applications with monitoring elements (item 5) and automated processing based on AI (item 8). Article 22 and 25 describe a certificate of eligibility for providing those services, issued by the Ministry of Public Security (Art. 24). The text does not say whether an operator's own learner-facing app counts as a service, or only a service provided to other organisations. The operator's model is a learner-facing product that the operator runs for its own learners. Whether that is a "service" under Article 21 is an open question, and this pack does not settle it. Counsel must decide. Article 22(4) would make a satisfactory cross-border dossier a condition for that certificate, so the two questions are linked.

## 8. What this decision does not cover

- It does not file anything. No dossier, Form 01a/01b, Form 09 or A05 notice has been prepared or sent.
- It does not state the cost or the schedule of the VPS move.
- It does not verify any vendor location. Brevo, Cloudflare and the model provider locations are **OPEN** and must come from their terms.
- It does not cover the 2026 sanctions decree. The operator's brief says Decree 330/2026/ND-CP has applied since 19 Aug 2026; the text was not read for this pack. The Law 91 Article 8 maximum for a cross-border violation is 5% of the previous year's revenue, or VND 3 billion if revenue is nil (LexData summary; to be checked).

## 9. Open questions for counsel

1. **When did the first cross-border transfer happen?** The 60-day clock depends on it. If personal data has been on GCP since before 1 Jan 2026, is the dossier already late?
2. **Does a completed and deleted transfer still need a dossier?** If the operator moves data to Viet Nam and deletes the GCP copies, does the earlier period still count as a transfer that needed filing?
3. **Is a Vietnamese VPS enough?** Does the server's location in Viet Nam, with a Vietnamese owner and no foreign managed-service layer, fully remove case (a)?
4. **Mail and Turnstile.** Which Vietnamese mail provider and which challenge (if any) should the operator use? Is invite-only sign-up with Turnstile off an acceptable control?
5. **The desktop agent.** When a learner sets a foreign model provider on the desktop, who is the controller of that disclosure, and does the operator need a dossier for it?
6. **Licence.** Does the operator need a certificate of eligibility under Decree 356 Articles 21-25?
7. **Article numbers.** Confirm Law 91 Article 20 and Decree 356 Articles 17, 18, 20 and 22 in the Vietnamese text. The English versions here are secondary.
8. **Exemption (dd).** If payments are added, does the payment exemption cover the step that sends personal data to a foreign payment provider?
