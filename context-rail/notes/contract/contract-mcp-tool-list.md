---
primitive: note
preset: contract
title: Contract — MCP tool list
tags:
- contract
created: '2026-11-17T05:15:30Z'
updated: '2026-11-17T05:15:30Z'
---
# Contract — MCP tool list

## Scope

The BE-owned MCP tools the Agent may call. This is the only way model-visible tools reach
product data.

## Terms

- FastMCP at `/mcp`, Streamable HTTP, reachable only on the internal network.
- Tokens are verified with a JWT verifier using BE's public key; every tool resolves user
  and workspace from the token and re-checks permissions with the same services as REST.
- Tool names, descriptions and schemas are pinned in `mcp-tools.lock.json`; the Agent
  refuses to start on a mismatch.
- MCP has its own per-user rate-limit bucket, so agent calls cannot starve the user's own
  requests. Every call writes an append-only audit row.
- Tool names map from today's allowlist: `read_outline`, `read_lesson`, `propose_*`,
  `generate_quiz`, `remember_fact`; `ask_user` stays local to the Agent.

## Evidence

- `docs/contracts/02-agent-api.md`
- Agent `app/agent/tools.py`, `app/clients/be_mcp.py`, `mcp-tools.lock.json`
- BE `/mcp` router (P3 Agent-integration slice; currently not live).
