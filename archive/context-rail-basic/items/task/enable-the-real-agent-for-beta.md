---
primitive: item
preset: task
title: Enable the real agent for beta
status: todo
tags:
- task
- phase-1
- launch-blocker
created: '2026-11-09T13:23:07Z'
updated: '2026-11-09T15:02:46Z'
part_of:
- '[[personal-learning-loop]]'
depends_on:
- '[[clean-the-baseline-and-create-the-beta-tag]]'
---
Phase P1. Live evidence: qwen3.8-flash is available; a home_chat task succeeded on 2026-11-09 with tool_call -> tool_result -> content; the LangGraph home_chat path succeeded with adapter_version=langgraph-v1.

Remaining:
- One builder_chat task succeeds with events and a proposal.
- The daily token cap is enforced and the daily task cap is exercised.
- With the provider stopped, lessons, quizzes, progress and plans still work; agent/status returns a specific reason.
- Both price keys are set for the USD cap.
- The exposed provider key is rotated.
- No dead AI placeholders remain in the UI.
- The production compose flag change is reviewed; keep PLATFORM_AGENT_ENABLED=false until this task is evidenced.
