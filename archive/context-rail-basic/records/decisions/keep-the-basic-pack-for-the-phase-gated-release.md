---
primitive: record
preset: decision
title: Keep the basic pack for the phase-gated release
tags:
- decision
- cto
- roadmap
id: 01M70GYYTH7TB63YD0F8KX92AA
kind: decision
at: '2026-11-09T16:06:19Z'
actor: human
about:
- ship-the-lumalearn-course-native-learning-mvp
data: {}
digest: 2af517177247d45444025979b1c08342981da764fdc7d9a152aa88df7c458495
---
Choice: keep the `basic` pack for the current release; do not switch to `flow` or `scrum` mid-release.

Rationale: the store is already shaped as goal -> scope -> milestone -> task with phase tags. `flow` introduces epics/stories and `scrum` requires a sprint hierarchy; both would force a re-seed and a new pack approval. The full rail capability needed now is checks, the loop, codegraph, adapters and the CI gate, not a different hierarchy.

Consequences: revisit after the beta if sprint/story planning becomes necessary. A pack switch is a human-approved migration, not a CTO-side change.
