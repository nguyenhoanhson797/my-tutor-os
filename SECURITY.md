# Security policy

MyTutorOS is a learning product: a FastAPI API, an AI agent, a background
worker and a Next.js web app (`monolith/application/`), plus a Windows desktop
shell (`desktop/`) that runs the monolith on the user's own machine.

## Report a vulnerability privately

Do not open a public issue, pull request or discussion for a security problem.

Use GitHub's private advisory channel for this repository:

**https://github.com/nguyenhoanhson797/my-tutor-os/security/advisories/new**

That report is visible only to the maintainers. If you cannot use the form,
open an issue that says only that you need a private channel and wait for a
maintainer to reply; do not put details, proof-of-concept steps or affected
users in it.

**The repository is private today.** Until it is public, the advisory form and
the issue tracker are reachable only by people the owner has invited, so this
policy covers maintainers and invited researchers, not the general public. A
public contact route is an owner decision that is still open; publishing it is
a launch item, and this file must be updated with it.

Please include, as far as you know it:

- what the problem is and the impact you believe it has;
- the exact version, commit or release you tested, and whether it was the
  hosted service, a self-hosted deployment or the desktop app;
- the steps to reproduce it, with the smallest example you have;
- whether you accessed any data that was not yours, and if so what and whose
  (we need this to meet our own incident and notification duties);
- how you would like to be credited, or that you prefer not to be.

## What happens next

These are targets, not a contractual service level:

| Step | Target |
| --- | --- |
| We acknowledge your report | 3 business days |
| We confirm the impact or ask for what we need | 10 business days |
| Fix, mitigation or a written disclosure plan | 90 days |

We will tell you what we found, whether we are fixing it, and when we plan to
publish. If a fix takes longer than 90 days we will say why and agree a date
with you rather than leave the report open. We will credit you in the advisory
unless you ask us not to.

## In scope

- Authentication, sessions, password reset, sign-up verification, OAuth and
  one-time codes.
- Authorisation and tenant isolation: reading, changing or deleting another
  learner's or creator's data; crossing between organisations.
- Uploads: file parsing and rendering, archive handling, virus-scanning
  bypass, path traversal, stored XSS in course content or rendered documents.
- The agent: prompt injection that escapes the tool policy, tool calls that
  reach another user's data, secret or provider-key exposure, spending limits
  that can be bypassed.
- Data export and account deletion: exporting another account's records,
  deleting without the required confirmation, data left behind after deletion.
- Provider keys and credentials at rest and in logs; secrets in error messages,
  telemetry or public payloads.
- The desktop app: local API exposure on the loopback interface, the update
  feed, and privilege boundaries between the app and the operating system.
- The deployment: image pins, exposed services, TLS and header configuration
  under `monolith/deploy/`.

## Out of scope

- **The unsigned Windows installer.** The desktop build is not code-signed
  (`desktop/README.md`, "Code signing and SmartScreen"), so Windows shows
  "Windows protected your PC" or a SmartScreen warning on first run. That
  warning is a known distribution gap, not a vulnerability. Report it only if
  the installer or an update payload is not the one we published, or if the
  update channel can be made to deliver someone else's binary.
- Missing security headers, cookie flags or TLS versions with no demonstrated
  impact.
- Volumetric denial of service, spam or resource exhaustion without a bypass of
  an existing limit.
- Reports produced only by an automated scanner, with no demonstrated effect.
- Social engineering of staff or users, and physical attacks.
- Vulnerabilities in a third-party dependency that are already public and have
  no MyTutorOS-specific impact; send those upstream. Tell us if our pinned
  version is affected.
- The contents of a course a creator published: a creator can publish what they
  like, within the terms. Report it through the abuse path in the terms, not as
  a vulnerability, unless it also breaks one of the boundaries above.

## Testing rules

Good-faith research is welcome, within these limits:

- Use your own accounts and your own data. Do not access, change or delete
  another person's data, and do not test against a real learner's account.
- Do not run denial-of-service tests, automated scanning at volume, or anything
  that degrades the service for other people.
- Stop as soon as you have proof of the issue; do not pivot, persist or
  exfiltrate data beyond the minimum needed to demonstrate it.
- Give us the agreed time to fix it before publishing. We will not pursue legal
  action against research that follows these rules; we cannot speak for third
  parties such as hosting providers.

## Code of conduct

Abuse, harassment and moderation reports are not security reports, but they use
the same private channel. See `monolith/application/CODE_OF_CONDUCT.md`.
