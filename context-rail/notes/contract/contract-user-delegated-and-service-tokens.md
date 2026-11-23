---
primitive: note
preset: contract
title: Contract — user, delegated and service tokens
tags:
- contract
created: '2026-11-17T05:15:28Z'
updated: '2026-11-17T05:15:28Z'
---
# Contract — user, delegated and service tokens

## Scope

The BE is the only identity authority. The Agent trusts BE-issued tokens and mints only
its own service tokens.

## Terms

- User token: RS256, `iss: mytutoros-api`, `sub`, `name`, `wid`, `tv`, audience
  `["mytutoros-api", "mytutoros-agent"]`, 30-minute expiry. BE re-checks account state,
  workspace membership and token version on every request.
- Delegated job token: BE issues it from the user token plus the Agent service token. The
  tool scope and maximum time come from BE's own ability table, never from the request.
  It carries `act`, `scope`, `jti`; BE checks its status and scope on every call.
- Service tokens: each service signs with its own key; BE → Agent has `scope:
  agent:internal`, Agent → BE has `scope: api:internal` and is accepted only on
  `/api/v1/internal/*` and the delegation route. Five-minute expiry, rotating `kid`s.
- No refresh token. Password change, recovery, disable, sign-out-all, workspace removal and
  account deletion bump `tv`.

## Evidence

- `docs/contracts/01-be-foundation.md`
- `docs/contracts/02-agent-api.md`
- Agent `app/core/security.py`; BE `app/services/delegations.py` and `app/routers/internal.py`.
