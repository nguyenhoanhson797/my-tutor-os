# Breach runbook: first 72 hours (sổ tay xử lý sự cố vi phạm dữ liệu cá nhân)

Status: **working runbook for the operator. Not reviewed by Vietnamese counsel.** It describes the steps the operator can take from the repo today, and it names the gaps that must be closed before the runbook can be relied on.
Basis: Law 91/2025/QH15 Article 23 (72-hour notice to A05, processor notice to controller, written record); Decree 356/2025/ND-CP Article 28 (content and Form 08), Article 29 (position and biometric data: notice to subjects within 72 hours; violation dossier kept at least 5 years after remedy), Article 13-14 (protection personnel and emergency response plans).
Companion files: `notices-and-consent.md` section 7 (breach notice to people), `dpia-draft.md` R9, `data-map.md` section 6 (processors that must be notified).

Article numbers for Law 91 come from LexData's unofficial summary; Decree 356 articles come from the English text read in part. Check every number against the Vietnamese text before use.

## 0. The clock

- **Starts** when the violation is **detected** (Law 91 Art. 23(1): "within 72 hours of detection"). Detection is when someone with responsibility for the system knows, or should reasonably know, that personal data may have been exposed. The runbook treats the first alert, report or log line as the start, and records that time.
- **Ends** when the notice is submitted to A05 (online or via the National Portal on Personal Data Protection, Decree 356 Art. 28(2), on Form 08).
- A processor (for example, Google Cloud, Brevo, the model provider) must tell the controller **promptly** (Law 91 Art. 23(2)). The 72-hour clock of the controller still starts on detection by the controller, so a processor's silence does not stop it.

## 1. Who does what

The operator is the only person with administrator access (`data-map.md`; DPIA R13). Until a second person is named, one person holds every role below. Decree 356 Article 13 requires a written decision for designated protection personnel; none exists (`dpia-draft.md` section 1). The roles are listed so the operator can see the gaps.

| Role | Duties in the first 72 hours | Named person | Status |
|---|---|---|---|
| **Incident lead** (controller) | Opens the record, decides the severity, approves every notice, signs the A05 notice, keeps the clock | Nguyen Hoanh Son | Named here |
| **Technical responder** | Contains the breach, preserves evidence, rotates secrets, runs the checks in section 4 | Nguyen Hoanh Son (single operator) | **OPEN**: no second person |
| **Protection personnel** (Decree 356 Art. 14(1)(d), 14(2)(d)) | Prepares the A05 dossier and the notice text, receives and reports the violation | **Not designated** | **Gap** (`dpia-draft.md` section 1) |
| **Processor liaison** | Asks Google Cloud, Brevo, Cloudflare and the model provider for their incident reports and logs; records their answers with times | Nguyen Hoanh Son | Named here; contacts **OPEN** |
| **Communications** | Drafts the notice to affected people (`notices-and-consent.md` section 7); sends it only after counsel approves | Nguyen Hoanh Son | Named here |
| **Counsel** | Reviews the A05 notice and the people notice before they are sent; advises on whether a notice to people is required | **Not engaged** | **Gap** |

## 2. Detection sources (what can start the clock)

No alerting or monitoring was found in the repo (`dpia-draft.md` section 4). The sources below are the ones the operator can check:

| Source | Where | What to look for |
|---|---|---|
| Application logs | Container logs (`json-file`, 10 MB x 5, `monolith/deploy/compose.prod.yaml`) | Repeated 401/403 on `/api/v1/auth/login`; `challenge_failed` on sign-up; `Refusal` events from the relay |
| Rate-limit counters (Redis, `mt:rl:*`) | Redis (`platform/ratelimit.py`) | Spikes on `login-ip:` or `recovery:` keys |
| Account lifecycle | `platform_lifecycle_state`, the deletion ledger | Unexpected deletions or ledger entries |
| Audit tables | `platform_agent_settings_audit`, `platform_catalog_curation_audit`, `platform_moderation_audit` | Settings or curation changes the operator did not make |
| Agent cost and usage | `/api/v1/agent/usage`, `PLATFORM_AGENT_GLOBAL_DAILY_USD` | Usage spike that could mean a stolen provider key |
| Provider consoles | Google Cloud audit logs, Brevo, Cloudflare | Access by unknown principals, bucket reads, SMTP abuse |
| Mail relay | `relay.audit` lines (install hash, template, result, recipient hash) | Burst of sends, or sends to unexpected templates |
| A person's report | `support@mytutoros.com` | Any message reporting that someone else's data is visible |
| Processor notice | Email from the processor | Their own breach, which may include our data |

**Gap:** nothing in the repo turns these sources into an alert. The operator must set one up, or accept that detection depends on someone reading the logs.

## 3. Phase 1: hour 0 to hour 4 (contain and open the record)

1. **Write down the detection time** (UTC) and the source. This is the clock start. Put it in the incident record.
2. **Open an incident record.** Create a file under `docs/compliance/vn/incidents/` (not created yet) named `YYYY-MM-DD-hhmm-<short-name>.md`. The record is part of the violation dossier, kept at least 5 years from remediation (Decree 356 Art. 29(1)(c)). Do not put secrets or personal data in it: refer to counts and IDs.
3. **Decide the severity** (section 5).
4. **Contain.** Choose the step that matches the source:
   - Compromised operator login: revoke sessions (`platform_sessions.revoked_at`), reset the password, and rotate `PLATFORM_SIGNING_KEY` only after counsel and the operator agree the effect on sessions.
   - Leaked provider key: rotate the key at the provider and in `monolith/deploy/.env`; set `PLATFORM_AGENT_ENABLED=false` and restart with `pwsh monolith/runtime/mtos.ps1 restart`, which reloads the API and worker on the checked-out code (`AGENTS.md`). Do not print values from `platform.env`.
   - Bucket or storage exposure: remove public access at the provider and list affected keys from `platform_assets` and `platform_package_results` (`object_key`).
   - Database exposure: take the affected service offline; keep the database snapshot for evidence.
   - Mail abuse: revoke the install in `RELAY_REVOKED_INSTALLS` (`relay/config.py`), or lower `RELAY_GLOBAL_HOURLY` on the relay host. Do not change `RELAY_PROVIDER` as a containment step: it switches the sending path, not the abuse.
5. **Preserve evidence before rotating.** Export the relevant logs and copy the affected rows to a read-only location. Record the hash of each file in the incident record.
6. **Tell the processors** whose systems are involved (section 6), and ask for their logs by a stated time.

## 4. Phase 2: hour 4 to hour 24 (scope the breach)

The scope questions below set the content of the A05 notice (Decree 356 Art. 28(1)(a)):

| Question | How to answer | Notice field |
|---|---|---|
| What happened, and when (start and end)? | Logs, processor reports, the detection time | Art. 28(1)(a): time, location, acts |
| Where (which system, which region)? | Section 1 of `ctia-decision.md`; `data-map.md` | Art. 28(1)(a): location |
| Which people were affected? | Count users by table and joined ID, not by name | Art. 28(1)(a): organisations, individuals |
| Which types of data? | `data-map.md` sections 1-5; flag any free text (notes, memory, agent prompts) | Art. 28(1)(a): types of data |
| How much data? | Row counts and object counts | Art. 28(1)(a): volume |
| Is any of it sensitive? | `dpia-draft.md` section 10; Decree 356 Art. 4 | Art. 28(1)(a) and the Art. 29 test |
| Is any of it position or biometric data? | Not designed in the product; check uploads | Art. 29 applies only if yes |
| What harm could follow? | Identity theft, exposure of private learning, loss of account access | Art. 28(1)(c): consequences |
| What have we done, and what will we do? | Section 3 steps, and the fix plan | Art. 28(1)(d): measures |

Also check the things most likely to widen the scope:

- Session tokens and identity tokens are stored as digests (`platform_sessions.token_digest`, `platform_identity_tokens.token_digest`). A leak of the digest table does not give a working token, but a leak of the signing key does. Treat `PLATFORM_SIGNING_KEY` as a secret that leads to account access.
- `PLATFORM_AGENT_KEY_ENCRYPTION_KEY` seals provider keys (`platform_provider_profiles`). Leak of this key plus the table exposes members' provider keys.
- Redis holds rate-limit keys that include e-mail digests and IP addresses (`data-map.md` section 8.11).

## 5. Severity and the notice decision

The operator must decide whether the breach "may harm national defence, security or public order, or the life, health, honour, dignity or property of data subjects" (Law 91 Art. 23(1)). That is the test that triggers the 72-hour notice to A05.

| Severity | Example | A05 notice | Notice to people |
|---|---|---|---|
| **High** | Account or session exposure at scale; sensitive free text exposed; provider key leaked and used | Within 72 hours (required) | Counsel decides within the 72-hour window; default is to notify |
| **Medium** | A few accounts exposed; logs with IP addresses leaked; no sensitive data | Within 72 hours if the harm test is met (counsel to confirm) | Notify the affected people if the harm test is met |
| **Low** | A rate-limit counter leaked; no personal data in the leak | Record only | No notice |

When in doubt, file. A late notice is a worse position than an early one with incomplete facts. Decree 356 Art. 28 allows a notice to be sent before all facts are known, as long as the notice says what is still unknown. **Counsel to confirm.**

## 6. Processors: what the operator asks for

Law 91 Article 23(2) requires a processor to tell the controller promptly. Decree 356 Article 12(2)(d) requires the contract with a cloud provider to oblige it to notify changes that affect personal data. Each processor below gets the same request in writing, with a time to answer:

| Processor | What to ask | Where the answer goes | Contact (OPEN where not in repo) |
|---|---|---|---|
| Google Cloud (hosting, PostgreSQL, Redis, storage) | Audit log for the affected project, time window, principals with access | Incident record | **OPEN**: account support contact |
| Brevo (SMTP) | Send logs for the window; any suspension | Incident record | **OPEN**: contact |
| Cloudflare (DNS, Turnstile) | Turnstile and DNS logs for the window | Incident record | **OPEN**: contact |
| Model provider (only if the agent is on) | Key usage log; any notice of exposure | Incident record | Depends on `PLATFORM_LLM_BASE_URL` |
| Backup remote | Access log; object list for the window | Incident record | **OPEN**: `BACKUP_RCLONE_REMOTE` (not read) |
| Mail relay host | Relay logs (`relay.audit`) | Incident record | **OPEN**: hosting not chosen |

Record the time each processor reply arrives. Do not paste their logs into the incident record if they contain personal data; keep them in the evidence store and refer to them by name and hash.

## 7. Phase 3: hour 24 to hour 72 (notify and record)

### 7.1 Notice to A05 (Form 08)

1. **Prepare** the notice with the content in Decree 356 Art. 28(1)(a)-(d): nature of the violation (time, location, acts, organisations, individuals, types and volume of data), contacts of the protection department or personnel, consequences, and measures taken and proposed.
2. **Submit** on Form 08 (Decree 356 Art. 28(2)), online through the National Portal on Personal Data Protection or to the specialised agency. Keep the receipt.
3. **Record** the time of submission and the receipt number in the incident record. That closes the 72-hour clock.
4. **If not all facts are known**, file what is known and state the unknowns with a date to update. **Counsel to confirm** this is acceptable.

Decree 356 Article 28 uses "notification of violations of regulations on personal data protection" for the Form 08 notice. It is not limited to breaches of sensitive data.

### 7.2 Notice to affected people

Required only where the harm test in section 5 is met, or where the Decree requires it. For position and biometric data, Decree 356 Article 29(1)(a) requires notice to the affected data subjects within 72 hours of detection, and 29(3) provides for a later notice where the controller cannot reach everyone in time. Use the template in `notices-and-consent.md` section 7. Counsel approves the wording.

Where the controller cannot reach every person in 72 hours, the Decree text read in part says the controller must say so and describe the public notice it made (Decree 356 Art. 29(3)). The clause was not read in full: **confirm the Vietnamese text before relying on it.**

### 7.3 Internal record

Keep for at least 5 years from full remediation (Decree 356 Art. 29(1)(c)):
- The detection time and source.
- Every decision, with who made it and when.
- The A05 notice and its receipt.
- Each notice to people and its send log.
- Processor requests and replies.
- Evidence files with their hashes.
- The remediation plan and the date each step closed.
- The post-incident review (section 8).

## 8. Phase 4: after 72 hours

- **Remediation.** Close every item in the scope list. Each closed item gets a date.
- **Update the dossier.** A breach that changes a purpose, a recipient or a processing activity triggers a dossier update within 10 days where Decree 356 Art. 20(2) applies, or a 6-monthly update under Art. 20(1). Counsel to confirm which applies.
- **Post-incident review.** Within 30 days, write down the root cause, the gap that let it happen, and the fix. Link the fix to the item in `dpia-draft.md` section 6 that it addresses (R1-R16).
- **Test the runbook.** Run a tabletop exercise at least once before launch. The exercise uses the same template and the same clock (Decree 356 Art. 14(1)(e): emergency response plans).

## 9. What is logged, and what is not

Logged in the incident record:
- Times in UTC: detection, each step, notice submission, processor replies.
- Counts and IDs of affected records. No names, e-mail addresses, passwords, tokens, or learning content.
- The hashes of evidence files.

Not logged in the incident record:
- Personal data itself, including e-mail addresses and IP addresses.
- Secrets, keys, tokens, and any value from `platform.env` (`AGENTS.md`).
- The content of learner notes, memory or agent prompts.

Logs the product keeps for security (`relay.audit`, Turnstile `remoteip`, rate-limit keys): these are the source of evidence. They are content-free by design, but they hold IP addresses and hashed e-mail. Keep them for the incident and the period in `dpia-draft.md` section 3.2.

## 10. How A05 is notified, in one page

1. Clock starts at detection (UTC time recorded).
2. Contain, preserve evidence, tell processors.
3. Scope using section 4 questions.
4. Decide severity and whether to notify (section 5).
5. File Form 08 with A05 through the National Portal or the specialised agency, within 72 hours (Law 91 Art. 23(1); Decree 356 Art. 28(2)).
6. Record the receipt and the time.
7. Notify affected people where the harm test or Art. 29 requires it, using the approved template.
8. Keep the violation dossier for at least 5 years from remediation (Decree 356 Art. 29(1)(c)).

## 11. Gaps to close before launch

1. **No second person.** A named protection officer and a named deputy are required (Decree 356 Art. 13-14).
2. **No alerting.** Choose one alert source from section 2 and test it.
3. **No written decision for protection personnel** (Decree 356 Art. 13(1)).
4. **No counsel engaged** for notices.
5. **No processor contacts** in the repo. Fill section 6.
6. **No incident record folder** (`docs/compliance/vn/incidents/`). Create it when the first incident happens, or keep the template below.
7. **No emergency response plan** on file (Decree 356 Art. 14(1)(e)). This runbook is the draft.
8. **Desktop breach.** A breach on a learner's own machine is the learner's to detect. The operator's duties depend on whether the operator is a controller for that data (`ctia-decision.md` section 3.1). Counsel to confirm.

## 12. Template: incident record

```
Incident ID:        YYYY-MM-DD-hhmm-<short-name>
Detection (UTC):    
Detection source:   
Reported by:        
Severity:           High | Medium | Low
Systems affected:   
Data types:         
Records affected:   (counts and IDs only)
Persons affected:   (count only)
Containment steps:  (time, step, who)
Evidence files:     (name, SHA-256)
Processor requests: (processor, time sent, time answered)
A05 notice:         (time submitted, receipt no.)
People notice:      (decision, time sent, channel, count)
Counsel review:     (who, date)
Remediation:        (item, done date)
Post-incident review: (date, root cause, linked R-item)
```

## 13. Open questions for counsel

1. Does the 72-hour period run from detection by the controller only, or from the processor's detection too? (Law 91 Art. 23(1)-(2).)
2. What is "detection" for a breach a processor reports late?
3. Does a breach of the general data type (not sensitive, not position, not biometric) require notice to the people within 72 hours? (Decree 356 Art. 29 covers position and biometric data.)
4. May the controller file the A05 notice with unknown facts, and update later? What is the update deadline?
5. Is the operator a controller or a processor for desktop data (`ctia-decision.md` section 3.1)?
6. What is the penalty for late notice under the sanctions decree (Decree 330/2026/ND-CP, in force 19 Aug 2026 per the operator's brief; **text not read for this pack**)?
