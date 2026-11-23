# Marketplace, Course Ownership & Sharing

## 1. Visibility scopes

Recommended scopes:
- `private`: owner/authorized collaborators only.
- `invited`: explicit account invitations.
- `group`: members of a named group.
- `organization`: members under an organization policy.
- `unlisted`: not discoverable through catalog search; access still requires policy/token.
- `public`: readable/discoverable under the course license and listing settings.
- `marketplace`: public listing with catalog metadata and optional commerce.

Visibility is not the same as permission. Define view, enroll, edit, publish, manage members, and export permissions explicitly.

## 2. Ownership and access

- Individual users can own private courses.
- Organizations can own courses independent of an employee account.
- Course collaborators have explicit roles: owner, admin, editor, reviewer, viewer.
- Learners receive access through enrollment or a grant; the course creator does not gain access to private learner notes/answers by default.
- Admin analytics should be aggregated and policy-governed; individual performance disclosure requires clear organization policy and learner notice.

## 3. Marketplace listing lifecycle

```text
Private Draft → Submitted for Review → Approved → Published Listing
                                      ↘ Rejected / Changes Requested
Published Listing → Suspended / Takedown / Archived
```

Controls required:
- Creator identity and contact/support information.
- Title/description/learning outcomes and syllabus.
- Course sample or preview.
- License/reuse statement and asset attributions.
- Content review/moderation status.
- Version and last-updated metadata.
- Report/takedown path.
- Review authenticity and abuse prevention.

## 4. Import/export

`.coursepkg` is the product-native package for MVP. Support package validation, checksums, schema migration, license display, unsupported component report, asset scan, and duplicate detection.

An imported package should default to a private draft. Do not auto-publish it. Preserve source creator, license, attribution, and original release reference. Editing/remixing must be blocked or limited when license permissions do not allow it.

## 5. Version and enrollment policy

- A course listing points to a currently published release.
- New enrollment pins to an explicit release.
- Existing learners do not silently receive changed content.
- Creator can mark a new release as recommended, required, or security-critical.
- Learners see a changelog and progress migration preview.

## 6. Paid marketplace (later)

Do not implement checkout until the following are planned:
- Creator identity verification and payout setup.
- Fees, revenue share, refunds, chargebacks, tax/VAT, invoices, and currency handling.
- Consumer cancellation/refund rules by target market.
- Fraud, fake reviews, promotional abuse, and content theft.
- Payout reconciliation and support escalation.
- Restrictions on children/student accounts and age-related obligations where relevant.

Keep payment provider behind an adapter. Do not store card data.

## 7. Moderation and trust

- Report content, copyright/IP issue, abusive creator, scam, unsafe interactive content.
- Triage queue with audit trail and creator appeal.
- Emergency takedown and replacement release.
- Automated malware/file scan for assets.
- Content provenance and license metadata visible to the reviewer.
- Policy for AI-generated material and disclosure where relevant.
- Ratings only from verified enrollment/usage, with moderation and anti-manipulation rules.

## 8. Marketplace is not the MVP bottleneck

Seed the product with a small set of curated courses and private imports. Prove that lesson authoring, consuming, and personalization are valuable before optimizing for a large public catalog or creator payout economy.
