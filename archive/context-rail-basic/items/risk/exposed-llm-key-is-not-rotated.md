---
primitive: item
preset: risk
title: Exposed LLM key is not rotated
status: todo
tags:
- risk
- phase-2
- security
- agent
created: '2026-11-09T15:01:20Z'
updated: '2026-11-09T15:01:20Z'
part_of:
- '[[personal-learning-loop]]'
severity: high
---
Trigger: the local provider key was used during development and was previously exposed.

Impact: cost abuse and provider-account compromise if the public agent is enabled with the same key.

Mitigation: rotate the key before any public traffic, keep it only in the server environment, set both token price keys so the USD cap is enforceable, and verify the provider-down path.

Owner: CTO before P2.2; owner supplies the rotated key outside chat.
