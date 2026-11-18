---
primitive: item
preset: slice
title: FE Agent UI
status: planned
tags:
- slice
created: '2026-11-17T05:15:23Z'
updated: '2026-11-17T05:15:34Z'
part_of:
- '[[fe-web-2]]'
depends_on:
- '[[fe-contract-client]]'
---
# FE Agent UI

## Objective

Give the learner and creator a usable Agent surface on the new services: threads per kind,
streamed runs, tool activity, questions, proposals and memory.

## Acceptance

- Thread lists exist per kind (`home`, `lesson`, `builder`) and one lesson thread is reused
  for a learner, enrollment and lesson.
- SSE runs render `metadata`, `step`, `tool_call`, `progress`, `tool_result`, `token`,
  `done` and `error`; tool arguments and result text never reach the browser.
- `question` prompts, proposal review and memory screens work; a course edit is applied
  only after the creator accepts the proposal in the BE.
- The limits admin view shows defaults, per-ability limits, per-user/workspace overrides
  and the change history.
- Reconnect, token expiry and three-open-stream limits are covered by tests.
