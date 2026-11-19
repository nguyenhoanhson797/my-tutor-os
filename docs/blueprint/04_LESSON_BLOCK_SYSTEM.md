# Lesson Block System — Authoring, Validation & Rendering

## 1. Objective

Create a stable, extensible content model that supports manual authoring, AI-generated drafts, consistent learner rendering, assessment, and safe course exchange.

## 2. Block contract

Every block should have:
- `id`: stable ID across edits/releases where it is the same instructional unit.
- `type`: registered component identifier.
- `schemaVersion`: version of the JSON payload contract.
- `data`: typed content data.
- `presentation`: optional appearance settings, not arbitrary CSS.
- `completionPolicy`: optional completion semantics.
- `sourceRefs[]`: optional source anchors/provenance.
- `visibility`: draft/learner/instructor-only if supported.

See `docs/reference/schemas/lesson.schema.json` for a starter JSON Schema.

## 3. Component registry

Each registered block type has four contracts:
1. **Schema/validator:** accepts or rejects payload; includes migration from older schemas.
2. **Editor:** form, rich text, or specialized UI that creates a valid payload.
3. **Renderer:** display/interaction for learners using the same contract as preview.
4. **Evaluator/event adapter:** optional response grading and progress events.

Avoid creating bespoke API endpoints for every visual block. Store validated typed data and use generic block CRUD, while sensitive assessment submission uses dedicated endpoints.

## 4. Recommended block catalog

### MVP blocks
| Type | Use | Notes |
|---|---|---|
| `heading` / `rich_text` | Explanations and structure | Sanitize HTML; store structured rich text or safe Markdown subset |
| `callout` | Key takeaway, warning, definition | Configurable semantic variant |
| `image` | Illustration and diagrams | Alt text required unless decorative; asset reference, not embedded base64 |
| `file_embed` | PDF or downloadable material | MIME allowlist, authorized asset URL |
| `video` | Lesson video | Provider/embed allowlist or hosted video; transcript/captions support |
| `code` | Code sample | Language tag, copy; execution disabled in MVP unless sandboxed |
| `diagram` | Mermaid/structured diagram | Sanitize and render through an allowlisted renderer |
| `quiz.single_choice` | One correct answer | Deterministic grading |
| `quiz.multiple_choice` | Multiple correct answers | Explicit partial-credit policy |
| `quiz.true_false` | Binary answer | Deterministic grading |
| `quiz.fill_blank` | Short exact/normalized answer | Case/whitespace/token policy; avoid fuzzy grading without disclosure |
| `flashcards` | Recall practice | Shuffle, reveal, confidence rating; schedule revision separately |
| `reflection` | Learner reflection | Private by default; never shared with creator automatically |

### Later blocks
- Match pairs, ordering, hotspot, branching scenario.
- Interactive chart/simulation with bounded inputs.
- Code exercise with ephemeral sandbox and resource limits.
- Assignment/project submission.
- Audio and narrated lesson segments.
- Timeline, concept map, math/formula, interactive 3D/animation.
- Live collaborative activity (only after concurrency and permissions are designed).

## 5. Editor UX

- Add block from searchable palette.
- Insert above/below; drag or keyboard move.
- Inline edit for text; property panel for structured blocks.
- Duplicate, hide, convert, delete with undo.
- Autosave draft with visible status and conflict resolution.
- Preview in learner mode.
- Block validation messages appear before publish.
- AI actions are scoped: “rewrite this”, “make simpler”, “add example”, “turn into quiz”, “generate diagram”, “translate”.

## 6. Renderer UX

- Same renderer package in preview and learner surface.
- Deterministic render from published payload.
- Lazy-load heavy media and interactive widgets.
- Show fallback for unsupported block version.
- Save learner interaction state via API, not by mutating the published block.
- Accessibility: semantic headings, keyboard controls, focus management, alt text, captions, reduced motion.

## 7. Security model for rich content

Do not execute arbitrary uploaded or marketplace JavaScript in the application origin.

Preferred order:
1. Native registered block components.
2. Constrained declarative interactions (e.g., question data, chart spec, Mermaid source with safe config).
3. Sandboxed iframe on a separate origin with strict CSP, no ambient credentials, narrowly scoped message protocol, resource limits, and explicit capability grants.

Sanitize text/HTML; scan uploads; validate URLs and MIME types; prevent SSRF by fetching external URLs only through a controlled service with private-network blocking and size/time limits. Treat all imported course packages and model-generated payloads as untrusted.

## 8. AI authoring pipeline

```text
Prompt / source material
  → outline proposal
  → creator approval
  → lesson draft generation (async job)
  → typed block validation
  → source/provenance checks
  → creator review/edit
  → publish snapshot
```

Generation should be resumable and idempotent by job + lesson + block generation key. A partial failure should preserve successful blocks and allow retry only for failed blocks. Model output is draft data, never direct HTML injection or automatic publishing.

## 9. Assessment grading rules

- Objective items: deterministic answer key and explicit scoring policy.
- Multi-select: define all-or-nothing or partial-credit formula.
- Fill blank: explicit normalization rules and acceptable variants.
- Open response: optionally AI-assist rubric feedback; keep raw answer, rubric version, model/provider metadata, feedback, confidence, and human override.
- High-stakes tests: human or deterministic validated grading; do not rely solely on an LLM.

## 10. Performance guidance

- Fetch course release outline and lesson payload in bounded requests.
- Do not fetch all videos/files when rendering text blocks.
- Cache immutable published release content at CDN/application cache where access permits.
- Keep progress writes small and idempotent.
- Use signed asset URLs with short expiry for private media.
- Measure editor typing latency separately from save latency.
