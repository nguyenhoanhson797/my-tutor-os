# Legal launch review: source offer, placeholders, route crawl

Prepared on 2026-11-23 for the owner and counsel, alongside PR #14
(`pr/legal-consent`, "Publish privacy policy and terms, add sign-up consent and
the AGPL footer"). This note does not change the legal text; it records what is
still open and the wording options for the source offer.

## 1. Source offer: the facts first

Checked in this repository today:

| Component | Licence | Evidence |
| --- | --- | --- |
| MyTutorOS application (this repo) | Apache-2.0 | root `LICENSE`; `monolith/application/LICENSE` |
| Upstream HKUDS/DeepTutor | Apache-2.0 | GitHub API `license.spdx_id` for `HKUDS/DeepTutor` |
| **PyMuPDF 2.1** (library linked into the service; imported by `reading/`, `services/parsing`, `services/rag`, `services/research`, `utils/` and `learning/`) | AGPL-3.0, or Artifex commercial | PyPI metadata for `pymupdf==2.1`; `monolith/application/requirements/lock.txt` |
| MinIO (object store, run unmodified in the desktop app's local runtime) | AGPL-3.0 | `monolith/runtime/README.md`, `monolith/deploy/IMAGES.md` |
| psycopg, psycopg-binary, python-telegram-bot, pyte | LGPL-3.0 | PyPI metadata; `requirements/lock.txt` |
| bidict, certifi, orjson, tqdm, BlockNote, lightningcss, DOMPurify, axe-core | MPL-2.0 | PyPI metadata; `web/package-lock.json` |
| caniuse-lite | CC-BY-4.0 | `web/package-lock.json` |
| PostgreSQL, Redis, Caddy, ClamAV, Mailpit | their own licences | image pins under `monolith/deploy/` |

The live cloud host runs Caddy, the API, PostgreSQL and Redis only, with uploads
on the VM's local disk (`PLATFORM_ASSET_STORAGE=local`); it does not run MinIO or
ClamAV. MinIO is part of the desktop app's own local runtime, not the cloud host.

The footer used to link to this repository with the label "Source code
(AGPL-3.0)". It now opens `/licenses` ("Open-source notices"), a neutral page
that lists the components and their licences. Two problems with the old link,
kept here because the choice still belongs to counsel:

1. The repository was **private** at the time, so the link was a dead end for
   every user who was not the owner. A source offer that only the owner can
   open satisfies nobody, and it is the same class of defect as the 404 links
   this launch is fixing.

   **Resolution, 2026-12-19:** the repository has been **public** since
   2026-12-09 (`nguyenhoanhson797/my-tutor-os`, visibility PUBLIC). The owner
   has decided that this public repository **is the source offer**: it carries
   this application's source; each component's own source is linked from
   `/licenses`. The `/licenses` page and the footer keep the neutral
   "Open-source notices" label and link the upstream source of each component;
   the repository is public, so the old dead-end problem is gone.
2. The label may be inaccurate. AGPL-3.0 §13 applies to a **modified** AGPL
   program that users interact with over a network. MinIO runs unmodified, and
   the application's own licence is Apache-2.0. If counsel agrees that no
   modified AGPL component is served, there is no §13 duty to offer *our*
   source; the duty is to make MinIO's source available, and it already is at
   its upstream project. The repository being public would satisfy the offer
   if counsel confirms that linking PyMuPDF does not make the served program
   modified.

   **Supplement, 2026-11-30:** PyMuPDF 2.1 is imported by the service (table
   above). It is a library in the same process as our code, not a separate
   program like MinIO, so the "only unmodified AGPL components" premise no
   longer holds on its face. Whether that combination is a single work, and
   what the source offer should then be, is counsel's call. The notices page
   and `THIRD_PARTY_NOTICES.md` now state the fact; they do not decide it.

Do not take this note as legal advice: it is the evidence counsel needs. The
owner has already decided the practical question (2026-12-19): the **public
repository is the source offer**. The two wording options below remain for
counsel to confirm or refine; they no longer depend on a private URL.

## 2. Wording options

**Owner decision, 2026-12-19: the public repository is the source offer.**
`nguyenhoanhson797/my-tutor-os` has been public since 2026-12-09. It carries
this application's source; each component's own source is linked from
`/licenses`. The short paragraph in Option A can be used as its explicit
wording; the `/licenses` page already lists each component and links its
upstream project. Option B stays available only if counsel concludes that
linking PyMuPDF does not make the served program "modified" under §13 - and
even then the public repository stays open.

### Option A - a source offer is required, and the owner has made it

The offer already exists: `https://github.com/nguyenhoanhson797/my-tutor-os`
carries this application's source, at no charge, under the components' own
licences; each component's own source is linked from `/licenses`. To make it
explicit on the surfaces:

- `/licenses` page: add a "Corresponding source" entry with the **public source
  URL**, and keep the neutral footer label **"Open-source notices"**.
- Terms section, "Open-source notices" (drafted today, placeholder marked):

> MyTutorOS is built on open-source software and runs an AGPL-3.0 component
> (MinIO). If you interact with this service over a network, you may obtain the
> Corresponding Source for the version we deploy, at no charge, from
> **https://github.com/nguyenhoanhson797/my-tutor-os** or by writing to
> **[PLACEHOLDER: legal contact]**.
> The source is offered under the licences of its components; nothing in these
> terms restricts rights you have under those licences.

- Privacy policy: no source clause needed; it is not personal-data processing.

### Option B - no separate source offer, with every component disclosed

Keep the licence facts visible without claiming a duty that does not exist. As
of 2026-11-30 this option holds only if counsel concludes that linking PyMuPDF
does not make the served program "modified" under AGPL-3.0 §13.

- `/licenses` page: the shipped list (application Apache-2.0, upstream
  DeepTutor Apache-2.0, PyMuPDF and MinIO AGPL-3.0, psycopg and the other LGPL
  and MPL components, PostgreSQL, Redis, Caddy, ClamAV), with the upstream
  project link for each.
- Footer label: **"Open-source notices"** (shipped).
- Terms section "Open-source notices" (shipped, placeholder marked).

The page must stay in step with the deployed images. If counsel wants the
application's own source offered explicitly, add the public repository
(`https://github.com/nguyenhoanhson797/my-tutor-os`) to the page as the
"Corresponding source" entry; the repository is public, so linking it from the
public UI is now correct.

**Recommendation (updated 2026-12-19):** the repository is public and the
owner has made it the source offer, so the offer is in place whichever wording
counsel prefers. Option B remains the lighter wording if counsel confirms that
linking PyMuPDF does not make the served program modified under §13; otherwise
use Option A's paragraph with the public URL. No private URL is used anywhere
in the public UI.

## 3. Placeholder inventory

Every `[PLACEHOLDER:]` that this review originally rendered in
`legal-content.ts`. The facts around them come from the product code and the
deployment docs; only these values needed the owner or counsel.

| # | Where | What the owner or counsel must supply |
| --- | --- | --- |
| 1 | Privacy, "Who we are" | Legal entity name, registered address, DPO (if required) |
| 2 | Privacy, "Where it lives" | Hosting provider and the region(s) the service runs in |
| 3 | Privacy, "Where it lives" | Database, object-storage, email and challenge providers, and the transfer mechanism (adequacy decision or SCCs) |
| 4 | Privacy, "Your choices and rights" | **Monitored privacy/legal contact email** (was `privacy@mytutoros.example`, undeliverable) |
| 5 | Privacy, "Children and age" | Minimum age (16 or 18) and guardian-consent policy; audience not confirmed |
| 6 | Privacy, "The AI tutor" | Name the model provider before the tutor is switched on (not needed while it is off) |
| 7 | Terms, "The agreement" | Legal entity name and registered address |
| 8 | Terms, "Accounts" | Minimum age, consistent with #5 |
| 9 | Terms, "Disclaimers and liability" | Liability cap amount, or a fees-based formula |
| 10 | Terms, "Governing law" | Jurisdiction and venue |
| 11 | Terms, "Contact" | Same contact as #4 |
| 12 | Terms, "Open-source notices" | Counsel confirms the notices and whether any component needs a further source offer |
| 13 | `/licenses` page | Confirm the component/licence list against the deployed images |
| 14 | `LEGAL_EFFECTIVE_DATE` | Not set. The date line stays hidden until a real date is agreed and `LEGAL_EFFECTIVE_DATE_CONFIRMED` is set deliberately |
| 15 | Sign-up | Whether the explicit checkbox or click-through is the required consent evidence |
| 16 | Backend | No consent event is stored today; if evidence of consent is needed, sign-up must persist a version/timestamp |

### Owner answers received 2026-12-03

The owner supplied the values for #1-#5 and #7-#11, and they are now in
`legal-content.ts`; no `[PLACEHOLDER:` marker is rendered on `/privacy` or
`/terms`.

| Was | Value in the text |
| --- | --- |
| #1, #7 legal entity | Nguyen Hoanh Son, Ho Chi Minh City, Viet Nam |
| #1 data protection officer | None required; the sentence is omitted rather than marked |
| #4, #11 contact | `support@mytutoros.com` (verified working) |
| #2 hosting | Google Cloud, us-central1-c zone |
| #3 database and object storage | PostgreSQL and local-disk asset storage, on the same host as the API |
| #3 email | Brevo, sending as `support@mytutoros.com` |
| #3 challenge, DNS, email routing | Cloudflare (Turnstile) |
| #3 transfer basis | Provider SCCs or an equivalent published safeguard; no adequacy claim |
| #5, #8 minimum age | 18, in both documents (owner decision 2026-12-20, item 504 D4, superseding the 16 chosen on item 93 for the pilot) |
| #9 liability cap | The amount paid in the last twelve months (zero while the service is free) |
| #10 governing law and venue | The law of Viet Nam; the courts of Ho Chi Minh City, Viet Nam |

The owner accepted the copy on 2026-12-04 and the draft banner was removed by
that decision. That is not counsel sign-off: legal review is still outstanding,
and `LEGAL_EFFECTIVE_DATE_CONFIRMED` stays false so no effective date is shown.
#6 (model provider name), #12 (counsel's confirmation of the notices and
wording), #13 (image audit), #15 (consent evidence) and #16 (backend consent
event) are still open as described above. The source offer itself is no longer
open: the owner decided on 2026-12-19 that the public repository is the offer.

Other questions still open in the text but not marked with a `[PLACEHOLDER]`
marker: whether GDPR/UK GDPR applies at all (the policy says "where the GDPR
applies"). The adults-only question is answered: the service is for people aged
18 or over (owner decision 2026-12-20, item 504 D4, superseding the 16 chosen on
item 93).

## 4. Route crawl (trunk plus PR #14)

Method: enumerated every `app/**/page.tsx` route, every literal `href` in
`app/`, `features/`, `shared/` and `lib/`, the server nav catalog
(`mytutoros/platform/ui/catalog.py`) and the redirect table in
`next.config.js`; then checked the routes on the running trunk build where a
server was available. No dev server was started for this pass.

**Nav links: none 404.** Every destination the shell, account menu, learn rail,
auth cards and the new footer can reach has a page: `/learn/today`,
`/learn/courses`, `/learn/paths`, `/learn/progress`, `/discover`, `/settings`,
`/account`, `/account/memory`, `/workspaces`, `/notifications`, `/operator`,
`/platform-admin`, `/course-packages`, `/organizations`, `/signin`, `/signup`,
`/verify-email`, `/invites/<token>`, `/create`, `/create/paths`,
`/privacy`, `/terms`, `/licenses`.

**Reported 404s are not reproducible.** On trunk, `/discover` and
`/learn/planner` both return 200, matching what the web UI reported. The
`/learn/planner` route exists at `app/(product)/learn/planner/page.tsx`; it is
not in the rail because Today's alias marks it, not because it is missing.

**Dead URLs that are not nav links** (no page, no redirect, nothing links to
them):

| URL | Today | Note |
| --- | --- | --- |
| `/courses` | 404 | Only `/courses/<listingId>` exists; the bare catalog root has no index page |
| `/paths` | 404 | Only `/paths/<listingId>` exists |
| `/creators` | 404 | Only `/creators/<id>` exists |
| `/collections` | 404 | No page at all, but listed in the public/product route sets |

These four are listed in `PRODUCT_ROOTS`/public roots but have no index page.
Either add a redirect to `/discover` (small, safe) or remove the roots; nothing
in the UI links to them, so this is not a launch blocker.

**Redirects that look odd but are intentional:** `/` and `/learn` to
`/learn/today`; `/studio*` to `/create*`; `/planner` to `/learn/planner`;
`/learning-path` to `/learn/paths`; `/progress` to `/learn/progress`;
`/explore` to `/discover`; `/login` and `/register` to `/signin`/`/signup`;
retired surfaces (`/chat`, `/notebook*`, `/kanban*`, `/memory*`, ...) to
`/learn/today`; `/handoff` is a 404 in product-only mode by design.

**Fixed by PR #14:** `/privacy` used to redirect to `/account/memory`; it is the
policy page now (`next.config.js` rule removed). `/terms` did not exist.

**Stale deployment, not code:** the rehearsed prod container
(`my-tutor-os-prod-web-1`, built before the settings refactor) returns 404 for
`/settings`. Trunk has `app/(settings)/settings/page.tsx` and returns 200, so no
change is needed; the next image rebuild picks it up.

## 5. Smaller review points from PR #14

Fixed on top of the PR in `review/legal-gaps`:

- Sign-up now has the required checkbox the owner asked for (it was a passive
  sentence), still linking both documents.
- The undeliverable `privacy@mytutoros.example` contact is a marked placeholder.
- The "Effective 2026-11-23" line is hidden until review, so a draft no longer
  claims an effective date.
- Privacy gains a children/age section and an international-transfer
  placeholder; terms gain "Changes" and "Contact" sections.
- The footer no longer says "Source code (AGPL-3.0)" or links the then-private
  repository. It says "Open-source notices" and opens `/licenses`, which lists
  the application (Apache-2.0), upstream DeepTutor (Apache-2.0), PyMuPDF and
  MinIO (AGPL-3.0), the LGPL and MPL components, PostgreSQL, Redis, Caddy and
  ClamAV. The draft banner was removed on 2026-12-19 by owner decision, which is
  not counsel sign-off; the component list still awaits counsel's check.
- Terms gains an "Open-source notices" section that points at `/licenses`. The
  owner decided on 2026-12-19 that the public repository (public since
  2026-12-09) is the source offer; counsel may still choose the explicit
  paragraph in section 2, Option A.

Left for the owner (not changed):

- **SSR:** the legal pages live inside `ProductAppShell`, which renders
  "Checking your session..." before the session request resolves, so the policy
  text is client-rendered. Fine for users; weak for crawlers, no-JS readers and
  archival. Moving the legal and licences pages outside the product shell would
  fix it.
- **Footer reach:** the legal footer is on sign-in, sign-up, verify-email,
  invitation and legal pages, not in the signed-in shell. Consider one legal
  link in the Account menu so a signed-in user can reach the documents.
- **Licence position:** section 1; the label is neutral, and the source offer is
  the public repository by owner decision of 2026-12-19, with counsel's wording
  choice still open.
