# Agent live BE MCP

## Objective

Replace the `FakeBeMcp` test double with the real BE `/mcp` surface and prove the pinned
tool list and tenant isolation against the live service.

## Acceptance

- The Agent starts only when the live tool list matches `mcp-tools.lock.json`.
- The live BE-to-Agent E2E exercises a read tool, a proposal tool and a denial case.
- A point or row from another workspace is absent from both retrieval and tool results.
- The same run proves the delegation lifecycle, introspection cache and usage/limits reads.
- The result records the BE candidate, the Agent candidate and the exact E2E command.
