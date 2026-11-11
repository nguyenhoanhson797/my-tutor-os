---
primitive: note
preset: convention
title: Lean testing
tags:
- convention
- testing
- lean
created: '2026-11-09T15:26:08Z'
updated: '2026-11-11T12:52:15Z'
about:
- '[[ship-the-mytutoros-course-native-learning-mvp]]'
---
# Lean testing convention

Every CTO, implementer and reviewer follows `workspace/skills/lean-testing.md`.

- Start from existing checks and the smallest sufficient live probe.
- Zero new tests is valid; do not add a test family because a change feels large.
- Permanent tests need a named failure that existing checks miss and a recurring detection reason.
- Preserve targeted security, authorization, money, concurrency and protocol protection.
- No broad snapshots, implementation mirroring, coverage targets or test-count targets.
- The CTO reviews test additions for proportionality; the reviewer refuses speculative or weakened coverage.

There is no test-first policy. Lean testing is the only test policy; observing a test fail first is an optional technique, not a requirement.
