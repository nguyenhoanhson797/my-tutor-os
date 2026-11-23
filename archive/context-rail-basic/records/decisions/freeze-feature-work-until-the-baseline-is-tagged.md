---
primitive: record
preset: decision
title: Freeze feature work until the baseline is tagged
tags:
- decision
- cto
- release
id: 01M70D7PXDS1SERVRS89X97KHY
kind: decision
at: '2026-11-09T15:01:12Z'
actor: human
about:
- clean-the-baseline-and-create-the-beta-tag
data: {}
digest: 3252ec90632c249b13d8d4a2e5656fc83a4867d35afa64637bb43656c8854bf7
---
Choice: stop starting new feature work until the reviewed baseline is committed, root CI and status docs are true, and v0.1.0-beta.1 is tagged.

Rationale: the working tree is dirty, the Context Rail store is untracked, and the two implementation-complete tasks (integration adapters and LangGraph) cannot pass item_done because no candidate commit exists. Release evidence, review and rollback must name a commit. More features would widen an already uncommitted baseline.

Consequences: the candidate commit must include the integration-adapter and LangGraph work; that same commit is the candidate for closing both active tasks. Only P0 release work proceeds until the tag exists.
