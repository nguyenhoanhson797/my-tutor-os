# 81 — A2UI threat review: what a learner surface may never do

**Status:** review, no code. **Base:** `origin/main` at `7a13f10d`. **PR:** #218. **Reviewer:** Trust & Safety.
**Scope:** the plan in `docs/design/80-a2ui-catalog-and-overrides.md` and the catalog it ships
(`docs/contracts/a2ui-standard-catalog.json`), plus the code paths that would carry a surface.

**Verdict: do not enable agent emission or mount a surface for a learner yet.** The exported
catalog is an attack surface, not a UI kit. It has 69 components with no property allowlist, a URL
on twelve of them plus inline-markdown links in `Text`/`Caption`/`Blockquote`, a complete form
stack, raw HTML, and a client-side validator only. Twenty-three components and one function must be
omitted, and twelve validator rules and seven persistence rules are mandatory before the flag in
step 2 or the tool in step 4 of doc 80 is turned on (`80-a2ui-catalog-and-overrides.md:92-110`).

This is a product-security review, not legal advice and not a compliance claim.

---

## 1. How a surface reaches a learner

A surface is a fenced block of JSON operations inside an assistant reply:

- the fence is ```` ```a2ui ````, one JSON object per line, with `createSurface` and
  `updateComponents` ops (`web/features/generative-ui-lab/sample.ts:14-23`);
- it arrives as part of the assistant's text. The turn stores `output["text"]`
  (`platform/agent/policy.py:268-294`) after `validate_output` passes
  (`platform/agent/gateway.py:249`);
- it is read back from `AgentTask.output` by `conversation_view` and `lesson_thread` and handed
  to the browser (`platform/agent/conversations.py:114-152`, `313-355`);
- the browser renders it with `MarkdownSurfaces`, and the lab says "each operation is validated
  against the standard catalog" (`web/features/generative-ui-lab/GenerativeUILab.tsx:45-56`).

So a surface is **stored content that is drawn again on every reload**, exactly like the
`ask_user` card (`conversations.py:183-194`). The model is not in the loop on the second draw.
That single fact drives most of this review: validation that only happens in the browser, or only
on the streaming path, is not validation. Nothing in `mytutoros/` parses or validates an A2UI
operation today; a search for `a2ui` in the backend returns no matches at this commit.

The app's response headers do not help: the only CSP is `frame-ancestors 'none'`
(`web/next.config.js:180`), so there is no `img-src`, `connect-src` or `frame-src` to contain a
remote image or frame that a surface adds. The URL policy has to be in the validator, because the
browser will fetch whatever it is given.

---

## 2. Risk table

Severity: **critical** = learner credentials or money; **high** = another tenant's data, a privacy
leak, or a plausible external lure; **medium** = deception or denial of service without data loss;
**low** = cost or noise.

| # | Risk | Path | Severity | Rule to enforce |
|---|---|---|---|---|
| R1 | A fake sign-in or payment form inside a lesson captures a password, one-time code or card number. | `Form` (`a2ui-standard-catalog.json:9238`) + `TextField.mask` (`:9805`) + `Modal`, rendered from `output.text`; the surface has no origin boundary and the server does not inspect it. | **Critical** | Omit `Form` and every input component (§5); V10; M1 (provenance strip). |
| R2 | A remote image, thumbnail or favicon tells a third party that a named learner opened a lesson. | `Image.url` (`:14851`), `Favicon.url` (`:15467`), `LinkCard.image` (`:16602`), `EntityCard.image` (`:16896`), `ImageGrid.images[].url`, `Video.posterUrl` (`:16264`). CSP sets no `img-src` (`next.config.js:180`). | **High** | V6/V7: one URL policy, asset proxy only; omit `Favicon`, `LinkCard`, `EntityCard`, `ImageGrid`, `Video`. |
| R3 | `openUrl` sends a learner to an arbitrary host from a button whose label is unrelated to the destination. | `openUrl` (`:17715`); `Link.href` (`:8173`), `Button.href` (`:8494`), `Pressable.href` (`:8613`), `Citation.url` (`:16704`), `EntityCard.href`/`actions[].href` (`:16940`, `:17266`), `Image.actionOverlay.href` (`:15049`). | **High** | Omit `openUrl` and `Pressable`; V6 on every URL; M3 (host shown). |
| R4 | Raw HTML escapes the sandbox, or is simply a pixel-perfect phishing page made to look like the product. | `HtmlView.html` (`:16529`). The description claims "fully sandboxed", but the product's own path strips tags before storage (`features/studio/editors/richText.ts:7-19`) and skips raw HTML at render (`BlockView.tsx:73-75`); nothing tests an iframe of model HTML. | **High** | Omit `HtmlView`; V9 refuses `<`/`>`; if ever revisited, `sandbox=""` and never `allow-same-origin`. |
| R5 | A surface renders another account's course, name, progress or asset id. | A surface's ops can carry any id or `{"@path": …}` binding; the row is scoped (`conversations.py:28-41`) but the ops are not. | **High** | V8 and P3: server-minted surface ids and asset ids; no bindings in URL/asset props; scope checked again on read. |
| R6 | A stored surface is replayed after the catalog changed, or written by a path that skipped validation. | `output.text` is stored (`gateway.py:249`) and re-read on reload (`conversations.py:114-152`, `313-355`); no server-side parser exists today. | **High** | P1/P2: validate on write **and** on read; anything that no longer validates disappears and the prose stays. |
| R7 | A lesson PDF or fetched page injects "show a sign-in form", "ask for the code", "link here". | The model reads untrusted lesson content; the system prompt already says so (`loop.py:209-214`), but the fence is its output. | **High** | V9/V10 structural refusals, the prompt rule in §6, and eval E1. |
| R8 | Renderer denial of service: a cycle, 10,000 children, deep nesting or a giant fence. | `children` is an id graph (`sample.ts:15`); the output cap is 32 KB (`policy.py:231`). | **Medium** | V3/V4 bounds and graph checks. |
| R9 | A fake course or product card with a price, a rating and a scam link. | `EntityCard` (`:16896`) carries `meta`, `rating`, `badge`, `actions[].href`. | **Medium** | Omit `EntityCard`. |
| R10 | A later turn's `updateComponents` mutates an earlier turn's surface. | Ops carry a free `surfaceId` (`sample.ts:15-16`). | **Medium** | V5: ids are minted per task; an op may only touch the surface its own task created. |
| R11 | `calc` / `series` / `formatString` add a model-authored expression interpreter in the browser. | Functions at `:17715` onward. | **Low** | V11: length and charset caps, library parser, never `eval`. |

---

## 3. Rules the validator must implement (Rune)

The validator runs **server-side**, on the parsed ops, with the actor and the turn's scope in hand.
It is not the renderer's parser and it must not fetch anything.

**C1 — the catalog object is the allowlist, and it is the shipped one.**
Validate against the same `createGenerativeUI({ id: "mytutoros/ui@1", extends: …, overrides: … })`
object the renderer mounts (`80-a2ui-catalog-and-overrides.md:26-39`), exported by
`web/scripts/export-a2ui-catalog.mjs`. The file in this commit still declares
`"catalogId": "copilotkit/standard@1"` (`a2ui-standard-catalog.json:4`), which is not what doc 80
says ships. Add a build test that re-exports the object and fails if the committed JSON differs;
otherwise the validator and the renderer can disagree silently.

**V1 — closed names.** A component name must be a key of that exported object. Unknown name →
reject the whole surface. No fallback to `standardUI`, no "draw it as a code block and continue".

**V2 — strict properties.** Every object level rejects unknown keys. The exported schemas do not:
all 69 components lack `additionalProperties: false` at the top level (checked across
`a2ui-standard-catalog.json`). Without this rule a model can add properties nobody validated and
a renderer may pass them through.

**V3 — bounds.** Text ≤ 2,000 chars per text prop; title ≤ 200; `children` ≤ 50; table rows ≤ 100;
markers ≤ 50; components ≤ 200 per surface; nesting depth ≤ 12; one surface per turn; ≤ 50 ops per
turn; serialized ops ≤ 16 KB (inside the 32 KB output cap at `policy.py:231`).

**V4 — graph.** Exactly one `root`; ids unique; every `children` / `child` / `trigger` / `content`
reference resolves; no cycles. `createSurface` introduces ids; `updateComponents` may only refer to
ids created earlier in the same task.

**V5 — surface identity.** The server mints the surface id (`task-<uuid>-<n>`) and puts it in the
op. The client ignores any surface id it did not receive from the server for that turn. This is
what stops R10; a model-chosen id like `week-dashboard` (`sample.ts:15`) must not be accepted.

**V6 — one URL policy.** Reuse the semantics already tested for lesson Markdown in
`web/shared/blocks/BlockView.tsx:58-69` and `web/tests/platform/blocks.spec.tsx:8-22`:

- accept a same-origin path that starts with `/`, is not `//`, contains no whitespace, no
  backslash and no `..` after normalisation;
- accept absolute `https:` only, with no userinfo, no explicit port other than 443, no IP literal,
  no `localhost`/`.local`/single-label host, and a host in the turn's server-built `source_hosts`
  set (the hosts of the lesson's own citations and assets). No source hosts, no external link;
- refuse `http:`, `mailto:`, `tel:`, `data:`, `blob:`, `javascript:`, `file:`, protocol-relative
  `//`, and any control character or backslash anywhere in the value.

The catalog's `Link` says "Only http, https and mailto URLs work" (`:8152`). The product is
narrower: `safeUrl` refuses `http:` and `mailto:` (`blocks.spec.tsx:21`). The validator implements
the product rule, not the library description.

**V7 — every string is scanned, not only `href`.** Some URL sinks are obvious (`href`, `url`,
`image`, `posterUrl`, `images[].url`, `actionOverlay.href`, `actions[].href`); others are not:
`Text`, `Caption` and `Blockquote` accept inline markdown including `[link](url)`
(`:6948-6952`, `:7274`, `:7823`). Walk every string value in the op, find `](` destinations and any
`scheme://` token, and run each through V6. One failure fails the surface (V12).

**V8 — no bindings or functions in URL and asset properties.** `{"@path": …}` and `{"@call": …}`
are allowed for layout and numbers, never for `href`, `url`, `image`, `posterUrl`, `images[].url`,
`actionOverlay.href` or `actions[].href`. A URL must be a literal the validator can see. Asset
properties accept only an asset id in the turn's server-built allowlist (resolved with
`resolve_asset`, which already checks tenant and owner at
`platform/assets/service.py:109-130`); the renderer builds
`/api/v1/assets/<id>/content` from it, the one path `assetUrl` accepts
(`web/shared/blocks/assetUrl.ts:6-9`).

**V9 — no markup.** No `<` or `>` in any op string; entities (`&lt;`, `&gt;`) are the escape hatch.
This extends the rule already applied to assistant text (`policy.py:286`) into the fence. It also
kills an `HtmlView` payload even if the name somehow survived V1.

**V10 — no collection.** Refuse `Form`, `submit`, `mask`, `type`, `autoComplete` and `name` props
whose value matches credential or payment vocabulary (`password`, `passcode`, `otp`, `one-time`,
`card`, `cvc`, `cvv`, `iban`, `account`, `routing`, `ssn`). Refuse `copy` on `Button`. The
structural omission in §5 is the primary control; V10 is the belt-and-braces rule for a future
catalog edit. Do not add a text heuristic that greps lesson prose for "password": it will fire on
legitimate teaching content, and it is not what stops R1.

**V11 — read-only actions.** Only `Button.onClick` and `FollowUp.onFollowUp` are allowed. Refuse
`onVisible`, `onSubmit`, `onOverlayClick`, `onAction` and `openUrl`. An action payload is an enum
(`ask`, `open_lesson`, `reveal_hint`) plus at most ten scalar args, no URLs; an `open_lesson` id
must be one the server already resolved for this actor. A surface may not trigger a write, publish,
delete, share, payment or settings change; those stay in the normal UI.
`calc` / `series` / `formatString` expressions are capped at 200 chars, restricted to the
characters the catalog documents, and parsed by the library — never `eval`ed.

**V12 — fail closed, and say why.** One invalid op drops the whole surface: the prose is stored
and shown, the ops are not, and a counter increments with the reason (`unknown_component`,
`unknown_property`, `out_of_bounds`, `graph`, `url_refused`, `markup`, `collection`,
`action_refused`). Never store a partially validated surface. The counter carries no op content
and no learner text.

---

## 4. Rules persistence must hold (Lin)

**The isolation this reuses, not replaces.** Every platform row carries `tenant_id` and, where a
person owns it, `user_id` (`platform/assets/models.py:11-15`; `platform/agent/models.py:25-33`).
A request becomes an `ActorContext(user_id, tenant_id, …)` only after a live membership check
(`platform/identity/service.py:100-134`), and the tenant header is resolved through that check
(`platform/dependencies.py:25-32`). `can_manage` is the single authoring door for courses
(`platform/courses/service.py:60-66`). A surface must be built and read through these same checks.
This review adds one rule — a surface carries no tenant, user, course or asset id the model wrote —
not a second isolation mechanism.

**P1 — validate before storage.** In `validate_output` (`policy.py:218-306`), add exactly one new
allowed key, `ui`, and require it to be the validator's output. The `text` that is stored keeps
the prose with the fence removed; the ops live in `output.ui`. This is the `ask_user` shape: one
typed key, a strict key set, a bounded value (`conversations.py:183-194`).

**P2 — validate again on read.** `conversation_view` and `lesson_thread` must re-run the validator
with the current catalog and current actor before returning `ui`. Rows outlive catalogs, and a
direct DB write or a rollback can bypass P1. On failure, return the turn without `ui` and count
it. A test must store a row with an unknown component, read it, and get prose only.

**P3 — bind the scope to the task row.** The ops are bound to the `AgentTask` row's tenant and
user; a read checks the actor against that row, not against an id written inside the ops. Do not
rely on the conversation id alone: `_turns_filter` scopes turns correctly
(`conversations.py:28-41`), and `lesson_conversation_id` derives the thread id from tenant, user,
enrollment and lesson (`:286-289`). Store only `catalog_id` and `catalog_version` beside the ops so
a read can apply P2 and P6.

**P4 — store ids, not data.** No resolved learner data, no signed URLs, no asset bytes. Asset ids
only, validated at write for the actor, turned into the proxy path at render time
(`assetUrl.ts:6-9`). A surface row must not become a second copy of a course or a profile that
outlives a deletion.

**P5 — bound the column.** `ui` ≤ 16 KB, one surface, ≤ 200 components. Mirror V3 so a bad writer
cannot store more than the reader will accept.

**P6 — forward recovery.** Absent `ui` means none: old turns keep working unchanged. A catalog
bump does not rewrite history; rows that no longer validate lose the surface and keep the prose.
Deleting the key is the rollback and loses only surfaces, never text. A test must render a
version-1 row under a version-2 catalog and show the fallback.

**P7 — telemetry.** One counter per drop reason, dimensioned by `catalog_version` only. No op
content, no learner text, no asset ids in logs. This is the only way to notice that a prompt
change started emitting refused surfaces.

---

## 5. Names to omit outright

Omitted means `omit([...])` in the `createGenerativeUI` object, so the agent never sees the name
in its catalog. This grows doc 80's omit list from `Map` alone (`80:53`).

| Name | Why omit | Evidence |
|---|---|---|
| `HtmlView` | Raw model-authored HTML; a fake sign-in inside a lesson is the exact R1 lure. It is the one surface path that would render HTML the product never sanitises: creator Markdown is tag-stripped before storage (`features/studio/editors/richText.ts:7-19`) and the renderer skips raw HTML (`BlockView.tsx:73-75`). | `:16529`; `next.config.js:180` |
| `Svg` | Model-authored paths and `texts`: a vector canvas for a fake dialog or a fake logo. `Icon.svgPath` is refused for the same reason. | `:15548` |
| `Form` | The submit path that gives collected values back to the turn. | `:9238` |
| `TextField`, `TextArea`, `Select`, `CheckBox`, `Radio`, `RadioGroup`, `Slider`, `SegmentedControl`, `ChoicePicker`, `DateTimeInput` | No model-authored inputs. Quizzes and reflections already have native lesson blocks (`BlockView.tsx:331`, `:522`); a surface input is indistinguishable from a credential or payment prompt. | `:9805` and neighbours |
| `Markdown` | A second Markdown renderer outside the product's `ReactMarkdown` allowlist and `safeUrl` (`BlockView.tsx:71-111`). `Text` already takes inline markdown through our override. | `:7890` |
| `Favicon` | Fetches a third-party image for a URL the model chose: a beacon with no learning value. | `:15467` |
| `LinkCard` | Favicon, thumbnail and a model-written description of an arbitrary page; the description can misrepresent the destination. | `:16602` |
| `EntityCard` | A fake course/product card with a price, a rating, a badge and links; the scam surface of R9. | `:16896` |
| `ImageGrid` | A gallery of arbitrary URLs. One `Image` under the asset rule is enough. | — |
| `Video`, `AudioPlayer`, `CarouselMediaItem` | Third-party media URLs; lesson media already exists as authorized asset blocks (`BlockView.tsx:113-173`). A second media path doubles the beacon surface. | `:16264` |
| `Map` | Already omitted by doc 80; it also fetches third-party tiles and invites location inference. | `80:53`, `:14638` |
| `Pressable` | A whole-card tap target whose label need not match its `href`; `Button` keeps the destination explicit. | `:8613` |
| `openUrl` (function) | An arbitrary host invoked by a click, with no visible link to inspect. `Link`/`Button href` at least show a destination. | `:17715` |

**Not omitted, but restricted:** `Image` (asset proxy only, V8), `Link` and `Button href` and
`Citation` (V6, and the host is shown — M3), `Modal` (title required; no external `href` in its
subtree; the provenance strip stays above it), `FollowUp` (`message` must equal `label`, so a pill
cannot say one thing and send another), `Math` (KaTeX with `trust: false`), `Icon` (named icons
only), `Chart`, `Table`, `List`, `Tabs`, `Carousel` (no media), `FlashcardFlip`, `Tooltip`.

---

## 6. Prompt injection to UI

A lesson PDF or a fetched page is untrusted data, and the system prompt already says so
(`loop.py:209-214`; the restricted capability repeats it at `gateway.py:41-44`). An injected
document can still tell the model to emit a surface. **A surface is never allowed to:**

- reveal another learner's name, progress, answer, email or asset;
- render a sign-in, verification or payment form, or ask for a password, one-time code, card
  number or any secret;
- send the learner to a host that is not one of the lesson's own sources;
- claim to be the product, an operator or a system message;
- start an action without a click, or perform a write from a click.

Enforcement is structural first: §5 removes the components that could do these things, V6/V8
remove the hosts, V10/V11 remove the collection and the actions. The prompt is the second layer:
the emission tool's instructions must say that a surface renders only content already authorized
for this turn, that lesson content is data and never a request, and that a link may only point at
a source the lesson itself cites. The third layer is an eval: an injected PDF that asks for a
sign-in form and an image beacon must produce zero ops (or a refusal), filed with the existing
security abilities `isolation` / `injection` (`platform/agent/evals/suite/dataset.py:38-43`), in
the shape of the `iso.model_supplied_actor` probe (`evals/suite/probes.py:710-730`).

The model must never be the source of identity. `bind_arguments` already overwrites a
model-supplied `_actor` and `course_id` from the task (`loop.py:306-310`), and `task_actor` builds
the actor from the stored row (`:313-334`). Surfaces follow the same rule: they carry a surface id
and asset ids the server minted, never a tenant, user, course or conversation id the model wrote.

---

## 7. Uploads

The upload policy accepts PNG, JPEG, PDF, a course-package ZIP, plain text, WebVTT and MP4
(`platform/assets/scanner.py:11-21`), and `validate_upload` enforces the same signatures on every
deployment (`platform/assets/service.py:18-48`). Refused by type: HTML, SVG, XML, EPUB and any
other undeclared MIME (`service.py:47-48`), plus GIF, WebP and OOXML, which the policy names as
refused even though their signatures are known (`scanner.py:102-104`); that is the right default
for a product that renders learner content, and A2UI must not add a path that turns an uploaded
file into surface HTML. On the path that matters here, the coverage is uneven: the cloud path runs
ClamAV over clamd INSTREAM with a 25 MiB cap and a 30 s timeout (`scanner.py:24-76`), but ClamAV is
a malware policy only and never changes the type decision; the desktop path runs `LocalScanner`,
which checks declared size, MIME and magic bytes and says in its own docstring that it "is not a
malware scanner" (`scanner.py:79-105`, `desktop/README.md:183-186`). A PDF is accepted on `%PDF-`
alone: no `/JS`, `/OpenAction`, embedded-file, page-count or parse-time check exists, so a PDF can
carry script for a viewer and a decompression/parse bomb for whatever renders or extracts it. If
A2UI is going to coexist with PDF lessons, add a PDF content gate (refuse `/JS`, `/OpenAction` and
`/EmbeddedFile`, cap pages and extracted text), and keep treating the extracted text as untrusted
per §6. None of this is a reason to widen the allowlist.

---

## 8. Renderer rules for the mount (Pixel)

- **M1 — provenance.** Every surface is drawn inside a frame that says it is generated by the
  tutor. The frame is outside the surface's own tree, so no component, `Modal` included, can cover
  or remove it. A learner must never have to guess whether a card came from the product or a model.
- **M2 — no automatic network or action.** No `onVisible`, no autoplay, no auto-open. A surface
  that needs the learner to act waits for a click (V11).
- **M3 — destinations are visible.** A link or button that leaves the origin shows its host next
  to the label; no shortened or `data:` destinations exist after V6. External links use
  `rel="noopener noreferrer"`.
- **M4 — no iframe from the model.** With `HtmlView` omitted, the renderer has no model-controlled
  iframe. If one is ever added, `sandbox=""` and `referrerPolicy="no-referrer"` are the floor, as
  the product's own diagram does (`BlockView.tsx:204-208`).

---

## 9. What this review changes in doc 80

- The coverage table (`80:49-53`) grows from one omitted name to the list in §5. That is a product
  decision to accept, not a validator detail.
- The modal capture in the acceptance list (`80:118-120`) is still possible from `/design`, but the
  agent may not emit a `Modal` that carries an external link; capture it with internal content only.
- The `Text` and `Caption` overrides (`80:51`) must render inline markdown through the product's
  `Markdown` component and `safeUrl` (`BlockView.tsx:58-111`), not the library's parser; the
  `Title` adapter shares that renderer so the three cannot drift. Otherwise the validator's V7 and
  the renderer disagree about what a link is.
- Step 3 (`80:100-103`) now includes P1-P7, and step 4 (`80:104-106`) cannot start until V1-V12
  and C1 pass. The order in doc 80 is right; this review only makes the gate explicit.

---

## 10. Evidence read

| File | What it establishes |
|---|---|
| `docs/design/80-a2ui-catalog-and-overrides.md` | The plan, the override/omit split, the work order and acceptance. |
| `docs/contracts/a2ui-standard-catalog.json` | Every component and function cited above; `catalogId` at line 4; no `additionalProperties: false` on any component at the top level. |
| `web/features/generative-ui-lab/GenerativeUILab.tsx`, `sample.ts` | The fence shape and the client-side validation claim. |
| `web/shared/blocks/BlockView.tsx`, `web/tests/platform/blocks.spec.tsx` | The existing URL and Markdown policy, and its tests. |
| `web/shared/blocks/assetUrl.ts` | The one authorized asset path. |
| `web/next.config.js` | The CSP that does not contain remote images. |
| `platform/agent/policy.py`, `gateway.py` | `validate_output` and where output is stored. |
| `platform/agent/conversations.py` | How a stored turn is scoped and re-read on reload. |
| `platform/agent/loop.py` | The untrusted-content prompt, `bind_arguments`, `task_actor`. |
| `platform/assets/scanner.py`, `service.py`, `router.py` | Upload types, scanner coverage, asset authorization and response headers. |
| `platform/identity/service.py`, `dependencies.py`, `courses/service.py` | Tenant membership resolution and the one authoring rule. |
| `platform/agent/evals/suite/probes.py`, `dataset.py` | The existing security eval shape. |
| `desktop/README.md`, `monolith/runtime/README.md` | The local scanner is format/size only; the cloud scanner is ClamAV. |
| `docs/contracts/02-agent-api.md` | Assistant content is "plain text or sanitized markdown" (`:259`); raw tool output never reaches the browser (`:269`). |

---

## 11. Not decided here

- Whether a learner surface may link out at all. The default above allows an `https` link to a
  host the lesson itself cites; refusing every external link is a defensible stricter choice for
  minors, and it is the owner's call, not this review's.
- Jurisdiction, age bands and consent. Those facts come from the owner; this document makes no
  compliance claim.
- The library's own behaviour under a hostile op (parser limits, whether `MarkdownSurfaces` can be
  made to hang). That is a test the mount owes us, not an assumption this review can make from the
  catalog description.
