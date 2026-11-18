---
primitive: item
preset: task
title: Fill production env and rotate secrets
status: todo
tags:
- task
- phase-2
- launch-blocker
created: '2026-11-09T07:21:38Z'
updated: '2026-11-09T15:03:18Z'
part_of:
- '[[hosted-operations]]'
depends_on:
- '[[provision-the-production-host-and-tls]]'
---
Phase P2. Set every owner value, remove placeholders, and keep deploy/.env mode 600.

Required additions:
- PLATFORM_PROFILE=free for the first host; scale only with external managed services.
- PLATFORM_S3_REGION.
- PLATFORM_AGENT_ENGINE and PLATFORM_AGENT_LANGGRAPH_TASKS (tool_loop is the default; langgraph for home_chat is the tested option).
- Real Google OAuth, SMTP (port 587 STARTTLS) and Turnstile values.
- Rotate the database, Redis and exposed LLM keys.
- Keep PLATFORM_AGENT_ENABLED=false until enable-the-real-agent-for-beta is evidenced; then enable it with both price keys in a reviewed change.

No placeholders, no secrets in git, chat or logs.
