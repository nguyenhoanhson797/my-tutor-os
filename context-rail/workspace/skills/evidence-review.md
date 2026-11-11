---
primitive: note
preset: skill
title: Evidence review
tags:
- validator
- reviewer
created: '2026-11-09T15:50:21Z'
updated: '2026-11-09T15:50:21Z'
about:
- '[[ship-the-lumalearn-course-native-learning-mvp]]'
description: Verify candidate binding, check freshness, acceptance mapping and scope;
  refuse missing evidence.
version: 1
schema: 1
name: evidence-review
---
# Evidence review

- The candidate commit is exactly the one the checks ran against.
- Check definitions are unchanged since they passed; inputs are recorded; freshness is fresh, not unknown.
- Every acceptance criterion maps to evidence.
- The diff stays inside the code area and the item's scope; any deviation is explained.
- No protected store document, adapter file or acceptance check was edited by the worker.
- No self-review and no reviewer model conflict.
- Failures and unknowns are visible in the report, not presented as success.
- Approve exactly what the evidence shows; refuse when evidence is missing or stale.
