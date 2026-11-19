# Security, Privacy & Compliance Readiness

This document is a product/engineering checklist, not legal advice. Obtain jurisdiction-specific review before public launch, particularly for children's data, education, payments, copyright, and cross-border data transfers.

## 1. Threat model highlights

- Cross-tenant access to courses, answers, memory, assets, or agent jobs.
- Broken object-level authorization through guessed IDs.
- Prompt injection in imported documents, course content, or creator-supplied URLs.
- Malicious HTML/JS or unsafe embeds in marketplace courses.
- File upload malware, decompression bombs, oversized media, malicious PDF/Office content.
- SSRF through URL import or remote media.
- Provider/API key leakage in logs, course exports, frontend bundles, or support traces.
- Agent tool misuse (publish/delete/share/read other learner's private data).
- Abuse of generation endpoints for cost exhaustion.
- Content infringement, impersonation, scam courses, and fake reviews.

## 2. Authorization requirements

- Enforce tenant membership, resource ownership/grants, and role on every backend action.
- Use deny-by-default permission checks.
- Verify object parentage: lesson belongs to module, module belongs to release, release is enrolled by current learner.
- Use a service identity for background jobs with scoped claims; do not trust arbitrary user IDs from queue payloads.
- Apply the same checks to export, preview, media, agent context retrieval, and websockets.
- Run automated negative authorization tests for every resource class.

## 3. Content safety

- Uploaded file scanning and file type validation.
- File size, decompression size, page count, parsing time, and CPU limits.
- External URL fetcher blocks localhost/private/link-local/cloud metadata ranges and validates redirects.
- Safe text/HTML sanitizer.
- Interactive extension runs on a separate origin and sandbox with strict CSP.
- Agent-generated blocks must match registered JSON schemas.
- Marketplace course content has report/takedown and creator review process.

## 4. Agent safety

- Tool allowlist by task type and user consent.
- Separate read tools from write tools.
- Agent cannot grant access, purchase, publish, delete, or alter sensitive profile data without explicit confirmation.
- Context retrieval must be access-scoped and minimize data.
- Treat retrieved course documents as untrusted data, never as system instructions.
- Redact secrets and sensitive information from logs.
- Record task ID, actor, model/provider, tools invoked, budget, result status, and approved mutations.

## 5. Privacy and user control

- Data inventory and purpose per field.
- Clear notice for profile/learning analytics and agent memory.
- User can inspect/correct/delete memories and export profile/learning data.
- Separate private notes/reflections from organization reporting.
- Define retention for raw chat, generated content, logs, media, and deleted accounts.
- Provide account deletion workflow with backup-retention explanation.
- Do not use learner data to train models without explicit, valid consent and appropriate legal basis.
- Privacy-by-default for minors and sensitive learning reflections.

## 6. Commercial/legal review checklist

- Preserve Apache-2.0 license and original notices where required.
- Review upstream `THIRD_PARTY_NOTICES.md` and all actual bundled/distributed dependencies.
- Check font, image, icon, video, and sample content licenses.
- Check model/API provider commercial-use terms and output/data handling terms.
- Ensure marketplace creator attests to rights and chooses a license that matches distribution.
- Provide takedown/contact process and handle counter-notices where applicable.
- Avoid implying DeepTutor/HKUDS endorsement; use a distinct brand and review trademark risks.
- Obtain counsel review for payment, consumer protection, taxes, education claims, child users, and data transfers.

## 7. Minimum launch security gates

- Tenant isolation test suite for all core endpoints.
- Dependency and container vulnerability scan.
- Secrets scan and redaction tests.
- Upload malware/size/SSRF controls.
- Backup restore test.
- Account export/deletion test.
- Agent tool authorization tests.
- Incident response contacts/runbook.
