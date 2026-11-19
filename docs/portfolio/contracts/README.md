# Published contracts

Generated documents that downstream components consume. Do not hand-edit.

## BE OpenAPI (`be-openapi.json`)

- Source: local three-service cutover candidate `0ecad58` (paths/catalog/search
  `d6f5da7` plus sharing/organizations `0ecad58`); not merged or pushed yet.
- Export: `uv run python -m app.openapi > openapi.json`.
- Size: 315,869 bytes; SHA-256
  `4607aa4d150b04394073d3a43f6fb2e0303309d28cf62ed1bdba4ccab6a59256`.
- Consumers: the FE contract client (`contracts:check` fails on drift) and the Agent internal
  routes declared in `contract-be-rest.md`.

Regenerate and replace this file whenever a BE change alters the OpenAPI document, and record the
replacement in the slice result.

## Agent contracts

The Agent API and SSE schema are documented in `docs/portfolio/records/contract-agent-api.md`.
The Agent OpenAPI document is published here when the Agent component lands.
