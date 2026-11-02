# Cloud MVP hosting and personal accounts: design

Date: 2026-10-31
Status: approved by the owner on 2026-10-31. Technical decisions and the implementation plan are in `docs/superpowers/plans/2026-10-31-cloud-mvp-plan.md`. Owner-blocked go-live items remain open.

## Intent

Put the tutoring platform on a public HTTPS address so real people can test it. Anyone can create an account with email and password or with Google. Creators build courses and invite other accounts into private courses. This MVP tests whether the product works for real users. It does not launch publicly.

## Goals

- One Linux server runs the platform over HTTPS on the owner's domain.
- Personal accounts sign in with email and password, or with Google.
- Sign-up is open. Email must be verified before an account can create or join anything.
- Any account can create a course and invite other accounts by email into a private course.
- Uploads are scanned by ClamAV. An upload stays quarantined if the scanner is unavailable.
- Backups leave the server. A restore is rehearsed before the MVP opens to testers.

## Non-goals

- Public catalog listing. It waits until moderation is verified.
- The AI assistant. It stays disabled until a rotated provider key is verified.
- Paid features, minors, high availability, multiple servers, or more than one region.
- Mobile apps.

## Anti-goals

- Exposing upstream DeepTutor routers or its first-registrant-admin behavior. Only the product entry point is served.
- Committing or printing secrets, provider keys, or learner data.
- Publishing courses to a public catalog before moderation is verified.

## Constraints

- The existing stack in `runtime/compose.yaml` is for local development. It binds ports to loopback, uses generated development credentials, sends mail to Mailpit (which sends nothing externally), and starts the API and web through Windows PowerShell scripts. It needs the production changes listed below.
- ClamAV needs about 4 GiB of RAM. The server should have at least 8 GB.
- DeepTutor keeps its own state in SQLite, JSON, and files. That state needs a persistent disk and a single worker.
- The product app mounts only the platform routers under `/api/v1`. The web client still calls upstream paths (book, chat, partner, and mastery WebSocket routes). Those calls would fail or must be removed from the product UI. Caddy's route allowlist must follow an audit of every web call.
- MinIO is built from unmodified official source. Its AGPL terms require license review before the server runs it for users. This is an open decision (see Decisions).
- Google sign-in needs an OAuth client that the owner creates in Google Cloud Console.
- Verification and password-reset email needs an SMTP provider account that the owner creates.

## Approaches

1. **One Linux server with Docker Compose (chosen).** This reuses the stack already built and tested locally. It costs least. The owner operates backups, updates, and HTTPS, which Caddy largely automates.
2. **Managed platform (Render, Railway, or Fly.io) with managed PostgreSQL and S3-compatible storage.** Less to operate. It needs a platform that offers a persistent disk for DeepTutor state and a single worker. It costs more and needs a second migration later.
3. **Large cloud provider with managed services.** Most control, most setup. Too heavy for an MVP.

Chosen: option 1. We can move to option 2 later, after the MVP proves the product.

## Architecture

Containers on one Docker network. Only the reverse proxy publishes ports.

| Container | Role | Published? |
| --- | --- | --- |
| `caddy` | HTTPS termination with automatic certificates, routes to web and API | Ports 80 and 443 only |
| `web` | Next.js production build (`next build` then `next start`) | No |
| `api` | Product FastAPI app, with the DeepTutor engine as a single-worker capability host | No |
| `worker` | Durable jobs and outbox consumer, email sending, scan dispatch | No |
| `postgres` | Product database | No |
| `redis` | Rate-limit counters and job coordination | No |
| `minio` | S3-compatible asset storage (pending the license decision) | No |
| `clamav` | Upload scanning, signatures only | No |

Changes from the local stack:

- Remove every loopback port mapping for backing services. They stay reachable only on the internal network.
- Add Dockerfiles for `web`, `api`, and `worker`. Add a production Compose file that overrides the development settings.
- Generate production secrets on the server into an environment file, owner-readable only, outside the repository. Never commit or print it.
- Use secure cookies for all sessions (the insecure loopback setting stays off).
- Mailpit is not used in production. Email goes through the chosen SMTP provider.
- Run the Linux deployment with shell scripts or Make targets. The PowerShell scripts remain for local development.

## Accounts

Email and password already exist in the identity module: sign-up, password hashing, sign-in, password reset with one-time tokens, and cookie sessions. This design adds:

- **Email verification (revised 2026-10-31).** A new account is unverified until it follows a one-time link. Unverified accounts can sign in and create private draft courses. They cannot publish, send or accept invites, or upload. The verification email is sent automatically at sign-up, and the web app offers a resend button. The original rule blocked course creation entirely, which left new users unable to use the product. Code check: the verification request and confirm endpoints already exist and set `email_verified`. Only the organizations module checks that flag today. Course creation, invites, and uploads do not, so each needs a gate added.
- **Google sign-in.** OpenID Connect authorization-code flow with Google. The app accepts only a Google identity whose email is marked verified by Google.
- **Account linking (my call).** If a Google sign-in has the same verified email as an existing password account, link them only when that password account is also verified. Otherwise refuse with a clear message. This prevents account takeover through an unverified address.
- **Rate limits.** Apply to sign-up, sign-in, password reset, verification resend, and invite sending. Counters live in Redis. Specific limits are set in the plan (my call).
- **Bot protection on sign-up (my call).** A managed challenge. Default: Cloudflare Turnstile, which has a free tier. The owner may choose another provider.

## Courses and invites

- Any verified account may create a course. It starts private.
- A creator invites an account by email. An invite stays pending until the invited account accepts it while signed in with that verified email.
- Private courses are visible only to their creator and accepted members.
- Public catalog listing is out of scope. The existing catalog and moderation work stays behind a flag that is off for the MVP.
- Code check: the sharing module has course grants but no pending-invite model, no invite email, and no accept endpoint. Email invites are new work for the MVP, not wiring. The plan must size it.

## Security and operations

- Firewall: allow SSH (key-only, root login disabled), HTTP, and HTTPS. Nothing else.
- Caddy redirects HTTP to HTTPS and sets standard security headers.
- Container restart policy: `unless-stopped`. Log rotation on every container.
- Health check on the API and a disk-usage alert.
- Backups: a nightly encrypted dump of PostgreSQL, the MinIO data, and DeepTutor's state directory, copied off the server. Keep 30 days (matches the platform design). The deletion ledger stays outside the backup rollback boundary, as the platform design requires.
- A restore must be rehearsed on a second machine before the MVP opens to testers. Restore must not bring back deleted accounts or deleted content.
- Upload scanning stays fail-closed.
- The AI assistant stays disabled. No provider key goes on the server until it is rotated and verified.

## Decisions

Owner decides (blocking):

1. Domain name for the site.
2. SMTP provider account for verification and reset email (for example Postmark, Resend, or Amazon SES).
3. Google Cloud OAuth client. The owner creates it and gives the client ID and secret to the server environment file only.
4. Server provider and size (at least 8 GB RAM, 80 GB disk recommended).
5. MinIO license: accept AGPL review and run it unmodified, or switch to another S3-compatible store before launch.
6. Off-server backup destination.
7. Who holds SSH access.

Settled by my calls (owner may override):

- Caddy for HTTPS.
- Turnstile for sign-up bot protection.
- The account linking rule above.
- Email verification required before any creation, invite, or upload.
- Nightly backups with 30-day retention.

## Open for the plan

- Exact rate-limit values.
- Container image digests and dependency scanning before first deploy.
- Whether the API and worker share an image.
- Audit every web call to an upstream path. Confirm which product screens use them, then remove or reroute those calls and set the Caddy allowlist from the result.
- Size the email invite feature (pending state, accept flow, invite email, rate limits).
- Add the verification gate to course creation, invites, and uploads.
- The restore rehearsal procedure and its pass criteria.
