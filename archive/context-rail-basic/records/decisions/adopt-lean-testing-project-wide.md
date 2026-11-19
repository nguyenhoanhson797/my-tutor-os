---
primitive: record
preset: decision
title: Adopt lean testing project-wide
tags:
- decision
- testing
- cto
id: 01M70F1DMGMM1XCC965P21NYPK
kind: decision
at: '2026-11-09T15:32:43Z'
actor: human
about:
- ship-the-lumalearn-course-native-learning-mvp
data: {}
digest: a029ab1a2d730a8112a14e51a94e166b9a35491df7f0436efc27d2e7a3d26ea1
---
Choice: lean testing is the project-wide testing policy for CTO, implementer and reviewer work. Zero new tests is valid; existing checks and a temporary live probe are preferred when sufficient. A permanent test requires a named failure that existing checks miss and recurring automated detection justifies; if admitted, test-first applies.

Rationale: cheap test generation removes none of the execution, diagnosis, review or maintenance cost. Test production is not proof of progress, and broad suites can hide the real product path. The project already has substantial coverage; the gap is proportional evidence and load/operations proof, not more files.

Consequences: the CTO reviews test additions for proportionality. Implementers must state the failure a permanent test protects; reviewers refuse speculative families, duplicate suites, broad snapshots, implementation mirroring and coverage targets. Targeted security, authorization, money, concurrency and protocol protection stays. Required project checks still run; no safeguard is weakened to make a check pass.
