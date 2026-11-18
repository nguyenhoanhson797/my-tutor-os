---
primitive: item
preset: risk
title: Uncommitted baseline blocks the release
status: todo
tags:
- risk
- phase-0
- launch-blocker
- release
created: '2026-11-09T15:01:15Z'
updated: '2026-11-09T15:01:15Z'
part_of:
- '[[fork-baseline-and-audit]]'
severity: critical
---
Trigger: git status shows modified tracked files and an untracked context-rail store. Both active tasks are implementation-complete but cannot pass item_done because there is no candidate commit, no checks and no review.

Impact: no release evidence can be tied to a commit; rollback, audit and the beta tag are impossible; the store itself is not in version control.

Mitigation: freeze features, review and commit the working baseline (explicit human authorization required), run CI and docs reconciliation, close the two tasks against that commit, then tag v0.1.0-beta.1.

Owner: CTO. This is the top release risk.
