# DeepTutor Book Model — Reference Notes

**Source:** https://github.com/HKUDS/DeepTutor/blob/v1.7.0/deeptutor/book/models.py  
**Tag:** v1.7.0  
**Observed:** 2026-10-30

This file is a short, authored summary of the upstream source, not a license-replacing copy of the complete file.

## Relevant source concepts

The module describes persistent Book state, including:
- `BookInputs`: snapshot of source inputs captured at creation.
- `BookProposal`: generated proposal.
- `Spine` / `Chapter`: chapter structure.
- `Page` / `Block`: content units.
- `Progress`: user progress and quiz statistics.
- `Book`: aggregate metadata persisted in a manifest.

The inspected `BlockType` enum includes the following values (the exact source may evolve):

```text
text, callout, quiz, user_note,
figure, interactive, animation, code, timeline, flash_cards,
deep_dive, section, concept_graph,
diagnostic, pretest, retrieval_practice, error_diagnosis,
module_test, progress_dashboard
```

The model also defines lifecycle/status values for Book, Page, and Block, including draft/compiling/ready/paused/error-like states. This suggests useful existing concepts for resumable content generation and partial block state.

## Product design implications

1. Reuse the idea of a typed block taxonomy, schema-backed payloads, and explicit lifecycle states.
2. Audit whether the current block payload is suitable for a stable editor/export contract; `extra="allow"` or flexible payloads need careful versioning and validation at product boundaries.
3. Avoid making the Book manifest the only source of truth for course releases and learner progress.
4. Build a renderer compatibility layer so lessons can be published and consumed independently of generation runtime.
5. Retain generation resume/partial failure behavior where it is robust, but separate draft generation status from published lesson availability.

## Must inspect in actual code

- Block payload submodels and all generator inputs/outputs.
- Frontend renderer mapping and unsafe HTML behavior.
- Book storage path and manifest persistence.
- User progress persistence and its relation to the content workspace.
- API contracts and schema migrations.
