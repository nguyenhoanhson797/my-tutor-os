---
primitive: item
preset: task
title: Add the LangGraph agent engine
status: blocked
tags:
- task
- phase-2
- launch-blocker
- agent
created: '2026-11-09T14:31:49Z'
updated: '2026-11-15T01:06:14Z'
part_of:
- '[[ship-the-mytutoros-course-native-learning-mvp]]'
resolution: Paused for the owner-approved three-repo rebuild; historical implementation
  evidence retained. Unblock needs archived-monolith candidate review or an explicit
  archival disposition.
---
Implementation complete; closeout pending the release candidate commit.

Evidence: unit tests 5 passed; platform suite green; live home_chat task fdb20051-... succeeded with tool_call -> tool_result -> content, one tool call, 1,336 estimated tokens, and platform_agent_tasks.provenance.adapter_version=langgraph-v1.

Close against the v0.1.0-beta.1 candidate commit with checks and review. Follow-up for write surfaces: extend-langgraph-to-builder-write-surfaces. Deep Agents is a later third engine, not part of this task.
