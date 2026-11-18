---
primitive: item
preset: risk
title: File authorities are single-host
status: todo
tags:
- risk
- phase-3
- scale
- architecture
created: '2026-11-09T15:01:22Z'
updated: '2026-11-09T15:01:22Z'
part_of:
- '[[hosted-operations]]'
severity: high
---
Trigger: the deletion ledger, staged-object registry and agent workspace are local files under PLATFORM_* paths.

Impact: multiple app hosts would split or corrupt the authorities; this is the hard boundary between a single-VM beta and a real multi-host deployment.

Mitigation: replace all three with shared DB/object-store adapters that preserve exclusive writes, monotonic audit and task scoping; prove with a multi-host test. This is the first 1M-user gate.

Owner: CTO; tracked as replace-file-authorities-with-shared-adapters.
