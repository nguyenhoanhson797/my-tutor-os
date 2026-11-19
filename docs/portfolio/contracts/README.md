# Published contracts

Generated documents that downstream components consume. Do not hand-edit.

## BE OpenAPI (`be-openapi.json`)

- Source: local three-service cutover candidate `9f3767a` (paths/catalog/search
  `d6f5da7`, sharing/organizations `0ecad58`, UI context `769ae90`); not merged or
  pushed yet.
- Export: `uv run python -m app.openapi > openapi.json`.
- Size: 327,079 bytes; SHA-256
  `6a56bc6d25474be5f067e8f76e3cf433db2abf2624547b025d8c5603a6922532`.
- Consumers: the FE contract client (`contracts:check` fails on drift) and the Agent internal
  routes declared in `contract-be-rest.md`.

Regenerate and replace this file whenever a BE change alters the OpenAPI document, and record the
replacement in the slice result.

## Agent contracts

The Agent API and SSE schema are documented in `docs/portfolio/records/contract-agent-api.md`.
The Agent OpenAPI document is published here when the Agent component lands.
