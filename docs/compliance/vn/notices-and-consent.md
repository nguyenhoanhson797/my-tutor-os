# Notices and consent: UI spec (đặc tả thông báo và sự đồng ý)

Status: **spec for the UI owner, not final legal text.** Counsel must approve every sentence before it ships. Nothing here is approved by counsel.
Audience: the UI owner and the product owner. The copy in quotes is a proposal in plain English. Vietnamese wording is for counsel to supply.
Basis: Law 91/2025/QH15 Articles 4, 9, 10, 14, 19, 20, 23, 24, 29; Decree 356/2025/ND-CP Articles 3, 4, 5, 6, 10, 17, 18, 19, 29. Decree 356 article numbers come from the English text read in part, and from secondary sources for the parts not read in full. Law 91 article numbers and sub-clauses come from LexData's unofficial summary and must be checked against the Vietnamese text.
Companion files: `data-map.md`, `dpia-draft.md`, `ctia-decision.md`, `breach-runbook.md`.

## 0. Principles for every notice

1. **Say what is collected, why, where it goes and how long it stays**, in words a learner can read (Law 91 Art. 4(1), right to be informed; Art. 9(1)).
2. **Consent is per purpose** (Law 91 Art. 9(4)(a)). One checkbox for everything does not meet that.
3. **Silence is not consent** (Law 91 Art. 9(4)(d)). No pre-ticked boxes (Decree 356 Art. 6(3)).
4. **Keep a record** of who consented, to what text version, when and how (Decree 356 Art. 6(1)-(2)). The operator carries the burden of proof.
5. **Name sensitive data as sensitive** when the consent covers it (Decree 356 Art. 6(4)).
6. **Do not claim what the code does not do.** Section 6 lists the current legal copy lines that must change first.

## 1. Privacy policy (the existing `/privacy` page)

### 1.1 Required content

The current policy (`monolith/application/web/features/platform/legal/legal-content.ts`) covers most headings. The items below must be present and accurate. Section 1.3 lists what must change.

| # | Content | Basis | Current copy |
|---|---|---|---|
| P1 | Who the controller is, how to reach them, and the protection contact | Decree 356 Art. 19(3)(a)-(b) (for the dossier); Law 91 Art. 4 | Present: "Who we are" names the operator and `support@mytutoros.com` |
| P2 | Every category of personal data, grouped | Law 91 Art. 2, Decree 356 Art. 3 (basic) and Art. 4 (sensitive) | Present, but no mention that notes and memory can hold sensitive data (P7) |
| P3 | Purposes, one per line | Law 91 Art. 9 (consent is given for each purpose, per LexData's summary of the principles) | Present under "Why we process it", but not per consent |
| P4 | Where data is stored, by country | Law 91 Art. 20; Decree 356 Art. 17(1)(a) | Present: "Google Cloud, us-central1-c". Must also name Viet Nam if the VPS move happens |
| P5 | Recipients and their countries | Decree 356 Art. 18(3)(a); Art. 17(1)(b) | Partly: names Brevo, Cloudflare, Turnstile, Google. Missing: the model provider (when the agent is on), the backup remote, the mail relay host |
| P6 | Retention for each category | Decree 356 Art. 19(3)(d) (dossier content); the policy must say how long each category is kept | Present: "How long we keep it". Must match `dpia-draft.md` section 3.2 |
| P7 | Sensitive-data notice | Decree 356 Art. 4(2), Art. 6(4) | **Missing** |
| P8 | Automated processing and AI tutor | Decree 356 Art. 10(3)-(4) (AI notice and opt-out, as translated) | Partly: "The AI tutor and agent are switched off in the launch deployment". The notice must say what it does when on, how to opt out, and the logic |
| P9 | Rights and how to use them, with the response periods | Law 91 Art. 4; Decree 356 Art. 5(1) | **Missing periods**; the copy says "the period the law allows" |
| P10 | Right to complain to the regulator | Law 91 Art. 4 | Present in general terms; name A05 (Department of Cybersecurity and High-Tech Crime Prevention, Ministry of Public Security) |
| P11 | Cookies and similar technologies | Law 91 Art. 29 (social networks: users must be able to refuse cookies and choose do-not-track, per LexData's summary) | Present. Turnstile cookie is mentioned |
| P12 | Children and age | Law 91 Art. 24 | Present: "18 and over". No check, so see section 4 |
| P13 | Breach and how the operator tells people | Law 91 Art. 23; Decree 356 Art. 29(2) | **Missing** |
| P14 | How the policy changes | Decree 356 Art. 5(1) | Present |
| P15 | Effective date | Decree 356 Art. 6 (clarity) | Present: `LEGAL_EFFECTIVE_DATE = "2026-11-28"`, but `LEGAL_EFFECTIVE_DATE_CONFIRMED = false`. Do not publish with the flag false |

### 1.2 Recipients and countries sentence

Replace "Where a provider processes data outside your country, we rely on that provider's standard contractual clauses. We do not rely on an adequacy decision for any provider." The phrase relies on GDPR concepts. Law 91 has no SCC or adequacy route (LexData: "Law 91 has no equivalent mechanism"). Proposed replacement, for counsel to approve:

> "Some of our providers store or process data outside Viet Nam. Viet Nam's law requires us to assess the risk of each such transfer and to file that assessment with the authorities before the transfer, and we do so as shown in [link to the dossier status]. The list of providers and their countries is below: [table]."

Do not publish that sentence until the dossier status is true (see `ctia-decision.md`).

### 1.3 Changes the current copy needs before launch

1. Add the sensitive-data notice (P7) and the automated-processing notice (P8) in full.
2. Replace the SCC sentence (section 1.2).
3. Add the response periods (section 3) to "Your choices and rights".
4. Name A05 as the complaint authority (P10).
5. Add the breach statement (P13) after counsel approves the wording.
6. Add the model provider, the backup remote and the mail relay host to the recipient table, or state that none is used while the agent is off.
7. Do not show the effective date until `LEGAL_EFFECTIVE_DATE_CONFIRMED` is true.

## 2. Signup consent

### 2.1 Current state

The sign-up form (`web/features/platform/legal/SignupConsent.tsx`) has one required checkbox, labelled "By creating an account, you agree to our Terms of Service and Privacy Policy." The label is a placeholder pending legal review (the component comment says so). There is no record in the backend (`data-map.md` section 8.13).

### 2.2 What the consent screen must do

Each item is a separate, unticked checkbox, with its own text. The form submits only if the required ones are ticked.

| Box | Type | Text (proposal) | Basis | Required to sign up? |
|---|---|---|---|---|
| C1 | Required | "I agree to the Terms of Service." | Contract (Law 91 Art. 19, performance of the agreement); counsel to confirm | Yes |
| C2 | Required | "I have read the Privacy Policy, and I understand what my account data is used for." | Art. 9(1) (informed); this is a notice acknowledgement, not consent for a separate purpose | Yes |
| C3 | Required | "I agree that MyTutorOS stores my name, email address and learning records on servers outside Viet Nam, as described in the Privacy Policy." | Art. 9 (consent), with the cross-border notice; only if the GCP stack stays | Yes, unless the VPS move is complete. If the VPS is in Viet Nam, delete C3 |
| C4 | Optional | "I agree that the AI tutor may send my messages and notes to [named provider] to answer me. This is optional." | Art. 9 (consent per purpose); Decree 356 Art. 10 | No. Shown only when the agent is on |
| C5 | Optional | "I agree to receive product emails from MyTutorOS." | Art. 9 (consent per purpose); marketing needs its own consent (Decree 356 Art. 6) | No. Not in the pilot unless the operator adds marketing |
| C6 | Required when the user is under 18 | Guardian consent, see section 4 | Art. 24 | Only for under-18 accounts |

Sign-up also needs the sensitive-data notice (section 5) above the submit button.

### 2.3 Record to store per consent

Add a `consent_records` table (new, not in the repo today) with: `user_id`, `purpose` (C1-C5 code), `text_version` (hash of the displayed text), `policy_version`, `given_at` (UTC), `method` (`web_checkbox` or `desktop`), `ip_digest` (salted, not raw IP), and `withdrawn_at`. Store the text itself by version, so the operator can show what the person saw (Decree 356 Art. 6(2)). The record must survive account deletion only as far as the law requires; counsel to decide.

### 2.4 Google sign-in

The Google button text "By continuing with Google, you agree to our Terms of Service" (`AuthPage.tsx`) is an acceptance of terms, not consent. Google accounts also go through the sign-up path (`identity/google.py`, `_new_personal_account`). The Google path must show the same C1-C3 boxes before the account is created. The backend now refuses to create a new account on the callback unless the sign-up consent (18+ and terms) was confirmed before the Google redirect and carried in the sealed OAuth state (`/auth/google/start?consent=1`); when it was, the callback stores the same consent rows as the email path. The sign-up page now sends that flag from its existing boxes: the Google button on `/signup` points to `/api/v1/auth/google/start?consent=1` only while both required boxes (terms and 18+) are ticked, and to the plain start route otherwise, so a new Google account with unticked boxes stays refused with the 18+ message. Sign-in from `/signin` never carries the flag, and an existing account still signs in unchanged.

### 2.5 Withdrawal

Consent can be withdrawn at any time (Law 91 Art. 9(4)(c)). Withdrawal must be as easy as giving consent. Provide a Settings control for each optional consent (C4, C5), and a written route (email) for the required ones. Withdrawal of C1 or C3 means account deletion. Withdrawal does not affect processing done before the request (Law 91 Art. 10(1)).

## 3. Data-subject requests: periods the UI must show

From Decree 356/2025 Article 5 (English translation read):

| Request | Acknowledge and explain the procedure | Carry out | Extension (once) | Source |
|---|---|---|---|---|
| Withdraw consent, restrict or object | **2 working days** | Stop within 15 days; ask a processor or third party to stop within 20 days | Up to 15 days, with reasons | Art. 5(2) |
| Access, correct, or provide a copy | **2 working days** | Within **10 days**; a processor or third party within 15 days | Up to 10 days, with reasons | Art. 5(3) |
| Delete | **2 working days** | Within **20 days**; a processor or third party within 30 days | Up to 20 days, with reasons | Art. 5(4) |
| Apply protective measures | 2 working days | 15 days | Up to 15 days | Art. 5(5) |

The operator's brief states the periods as 2 working days, 10 days and 20 days. They match Article 5(3) and 5(4). Article 5(2) and 5(5) add the restriction and protection periods the spec must also show.

**Product implications:**

1. **Request log.** Every request needs a record with: request ID, type, received time (UTC), acknowledgement time, due date, completion time, and whether an extension was used. No such log exists today (`data-map.md` section 8.15). Build it before the periods are promised in writing.
2. **Acknowledgement within 2 working days.** The operator must send the acknowledgement. The product's own export and delete routes give an immediate response in-app, but a written acknowledgement with the procedure is still required (Art. 5(1), (2)-(4)).
3. **Processor steps.** A deletion must reach processors (Brevo, the model provider, the backup remote). The 30-day processor period in Art. 5(4) is longer than the immediate local delete. Keep a list of which processors received what.
4. **Extension.** Only one extension is allowed, and it must be explained in writing with reasons (Art. 5(2)-(4)).

Backups are not a free exemption. The legal copy says deleted records "disappear as the backups expire" (30 days). Counsel must confirm that a backup within its 30-day life is acceptable under Decree 356 Art. 5(4), or the operator must describe the restore-and-delete step.

## 4. Age gate and children

### 4.1 Current state

- The sign-up form takes no date of birth and no age (`platform/identity/router.py`, `Signup`, lines 54-60).
- The legal copy says "The service is intended for users aged 18 and over", with no check (`legal-content.ts`, `AGE`). The owner set 18 on 2026-12-20 (item 504 D4), superseding the 16 chosen earlier.
- Law 91 Article 24: a child's data is exercised by the legal representative. Publishing a child's private life from age 7 needs the child's and the representative's consent (LexData summary). Decree 356 Article 9 (big data) and the children rules are in the Decree; the age cut-offs must be read from the Vietnamese text.

### 4.2 What the UI must do (proposal, pending counsel)

1. Ask for **date of birth** at sign-up. Store only "is 18 or over" as a boolean, plus the date of the check, unless counsel says the date is needed. The date is personal data under Decree 356 Art. 3(2).
2. If the person is under the minimum age, show a notice and stop. Do not create the account. The owner has set the minimum at 18 (2026-12-20, item 504 D4); counsel may still raise it. The Law 91 summary names 7 as the age for a child's own consent, so a second tier may apply.
3. For ages between 7 and the minimum, require a guardian's consent (a second account or a verifiable step) before the account is created. The verification method is an open question.
4. Do not ask for an identity-card image to verify age. LexData's summary of Law 91 Article 29 says social networks may not require photos or videos of identity documents to verify accounts. Counsel to confirm whether that applies to an education product.
5. The guardian relationship code in `mytutoros/api/routers/multi_user.py` is not mounted in the platform registry (`data-map.md` section 8.12). Do not promise a guardian feature in the UI until it is mounted and reviewed.

## 5. Sensitive-data notice

Shown at the point of collection: the notes field, memory, and the agent chat box, and at sign-up.

Proposal, for counsel to approve:

> "Some things you write here can be sensitive personal data under Vietnamese law, for example information about your health, your beliefs or your private life. We process it only for the purpose you see, and we store it on [the server location]. You can delete it at any time."

Decree 356 Article 6(4) requires that the person be told the data is sensitive when consent is asked for that data. Decree 356 Article 4(2) requires access rules and confidentiality measures for sensitive data.

## 6. Lines in the current copy that must not ship

1. "We rely on that provider's standard contractual clauses. We do not rely on an adequacy decision for any provider." (Law 91 has neither mechanism. Section 1.2.)
2. "The AI tutor and agent are switched off in the launch deployment." True in `compose.prod.yaml`. False for `compose.managed.yaml` and the desktop build, which default the agent on. The sentence must be made true for each deployment before it is shown.
3. "We will respond within the period the law allows." Replace with the periods in section 3.
4. "Encrypted backups are kept for 30 days." True in `monolith/deploy/scripts/backup.sh`. Counsel must confirm the basis (section 3).
5. "Google Cloud ... `us-central1-c` zone." True today. It stops being true after the VPS move, and the page must then be updated.
6. The effective date is shown with `LEGAL_EFFECTIVE_DATE_CONFIRMED = false`.

## 7. Breach notice to data subjects

Law 91 Article 23 requires the controller to notify A05 within 72 hours of detection, where the violation may harm the person. Decree 356 Article 29(1)(a) requires notice to the affected data subjects within 72 hours for position data and biometric data. For other data the text above does not state a subject-notice deadline. **Open for counsel:** whether the general rule requires notice to data subjects within 72 hours, and the wording.

Notice content (Decree 356 Art. 29(2), for position and biometric data; use the same list for others until counsel confirms):

1. Time and method of detection.
2. Type of data affected.
3. Severity and risk to the person.
4. Measures taken, under way and planned.
5. What the person should do.
6. Contact for the protection department or personnel.

The UI owner builds the notice template now. Sending it needs the runbook (`breach-runbook.md`) and counsel's approval of the text.

## 8. Test cases for the UI owner

- [ ] Sign-up cannot submit without C1 and C2 ticked.
- [ ] C3 is hidden when the VPS move is complete and the stack is in Viet Nam.
- [ ] C4 appears only when the agent is on, and is unticked by default.
- [ ] The consent record is written with the text version, and a test reads it back.
- [ ] Withdrawing C4 in Settings stops the agent from using the person's data in the next request.
- [ ] Google sign-up shows C1-C3 before the account is created. (Backend gate and consent record are in; the web page sending `consent=1` from its boxes is pending.)
- [ ] The age question is asked before account creation, and an under-age person is stopped.
- [ ] The request log records the 2-working-day acknowledgement and the due date for each request type.
- [ ] The export includes `platform_learning_quizzes` and `platform_ui_preferences` (`data-map.md` section 8.16).
- [ ] The sensitive-data notice appears on the notes field and the agent chat box.
- [ ] The effective-date line is hidden while `LEGAL_EFFECTIVE_DATE_CONFIRMED` is false.

## 9. Open questions for counsel

1. The minimum age and the guardian verification method (Law 91 Art. 24; Decree 356 Art. 9).
2. Whether date of birth may be collected, and for how long (Decree 356 Art. 3(2)).
3. The Vietnamese wording of C1-C5 and of the sensitive-data notice (Decree 356 Art. 6(4)).
4. Whether the "Terms of Service" acceptance (C1) is a contract basis under Article 19 or needs consent under Article 9.
5. Whether a backup within its 30-day life satisfies the deletion periods in Decree 356 Art. 5(4).
6. Whether the general 72-hour rule requires notice to data subjects for all breaches, or only for position and biometric data (Decree 356 Art. 29).
7. Whether the consent record must survive account deletion, and for how long.
8. Whether the "18 and over" minimum is enough for an education product with an AI tutor.
