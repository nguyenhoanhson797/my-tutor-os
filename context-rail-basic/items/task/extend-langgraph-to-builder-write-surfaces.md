---
primitive: item
preset: task
title: Extend LangGraph to builder write surfaces
status: todo
tags:
- task
- phase-3
- agent
- post-launch
created: '2026-11-09T15:01:30Z'
updated: '2026-11-09T15:04:27Z'
part_of:
- '[[personal-learning-loop]]'
depends_on:
- '[[enable-the-real-agent-for-beta]]'
- '[[add-the-langgraph-agent-engine]]'
---
Phase PHASE-3 (post-beta). Follow-up to the live home_chat LangGraph engine.

Acceptance:
- builder_chat, assist_block and assist_quiz can run through LangGraph behind a per-task flag.
- Tool operations map into the existing ProposalRecorder and accept/discard flow; the graph never writes the draft directly.
- The same allowlist, course authorization, tool budget, usage accounting and event semantics apply.
- Unit tests plus one live builder task; rollback to tool_loop remains one environment change.

Depends on enable-the-real-agent-for-beta and add-the-langgraph-agent-engine.
