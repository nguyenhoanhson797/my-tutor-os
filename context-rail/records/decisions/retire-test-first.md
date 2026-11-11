---
primitive: record
preset: decision
title: Retire test-first
tags:
- decision
- testing
- cto
id: 01M70G11CXA93S4PCZHC84Z825
kind: decision
at: '2026-11-09T15:49:59Z'
actor: human
about:
- ship-the-lumalearn-course-native-learning-mvp
data: {}
digest: cdc03576ddead60b1c9ff12c1807852e520db743a7e10812a97fdf64be2541af
---
Choice: retire the test-first policy entirely. Lean testing is the only test policy.

Rationale: the project already has substantial coverage and a lean-testing convention. A blanket test-first rule conflicts with zero-new-tests-is-valid, encourages speculative test files and adds maintenance without proving the product path. Watching a permanent test fail first is a useful technique, not a policy that every change must follow.

Consequences: remove test-first from the CTO and implementer profiles and delete the test-first skill notes. If a permanent test is admitted, it must still protect a named failure and targeted security, authorization, money, concurrency or protocol behavior. Reviewer checks test proportionality and evidence, not whether a red test was observed first. This supersedes the test-first clause in adopt-lean-testing-project-wide.
