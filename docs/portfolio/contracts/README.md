# Published contracts

Generated documents that downstream components consume. Do not hand-edit.

## BE OpenAPI (`be-openapi.json`)

- Source: `mytutoros-api` `main` merge `8261bc3d88b30a82eac5a339df07ca314b81d9f3` (candidate
  `01637a038d4084e9b6e308231e8355da6bb204ce`).
- Export: `uv run python -m app.openapi > openapi.json`.
- Size: 129,788 bytes; SHA-256
  `e7c35a38bd45ac4a5c1c2dcba171bffc1f8960dd062a1406e84e250d8ed21458`.
- Consumers: the FE contract client (`contracts:check` fails on drift) and the Agent internal
  routes declared in `contract-be-rest.md`.

Regenerate and replace this file whenever a BE change alters the OpenAPI document, and record the
replacement in the slice result.

## Agent contracts

The Agent API and SSE schema are documented in `docs/portfolio/records/contract-agent-api.md`.
The Agent OpenAPI document is published here when the Agent component lands.
