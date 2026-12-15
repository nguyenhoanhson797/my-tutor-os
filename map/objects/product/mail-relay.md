---
type: object
cluster: product
universe: live
status: verified
title: mail relay
description: Standalone FastAPI mail relay in monolith/relay sending fixed identity templates through Brevo.
entity: monolith/relay/relay/app.py
verified: 2026-12-15
commit: 082f7c78a35cabfe23d40d2889c2cab756c7deed
---

# Mail relay

The standalone FastAPI service in `monolith/relay/` that renders three fixed identity-mail templates (`verification`, `recovery`, `already_registered`) and delivers them via Brevo SMTP for desktop and monolith installs.

## Why this shape

It is deliberately not an open relay: callers cannot choose sender, subject, body or recipient domain; templates render server-side and the only variable is the opaque token (plus optional validated `base_url`). Every request is HMAC-SHA256 signed over a canonical body, nonces are single-use, per-install/recipient/IP and global limits apply, and the body is capped at 4 KiB. The Brevo key lives only in this service, never in the product's `platform.env` or desktop install. State (install registry, nonce cache, limiters) is in process memory, so the Docker image runs one uvicorn worker with a writable state directory.

## Shape

- Request contract in `monolith/relay/README.md:1-77`: `POST /v1/messages`, six signed fields (+ optional `base_url`), `X-Relay-Signature: sha256=<hex>` over canonical JSON, response codes table; registration at `:78-130`; templates/limits/env/logging/state/Docker sections follow.
- App seam `create_app` (`monolith/relay/relay/app.py:152`) with routes `POST /v1/messages` (`:205`), `POST /v1/installs/register` (`:278`), `/healthz` (`:201`), and `create_default_app` (`:352`); canonical signing in `canonical.py`, limits/nonces in `limits.py`, templates in `templates.py`.
- Packaging: `monolith/relay/Dockerfile` uses `python:3.13-slim` (`:2`), copies `requirements.txt` and `relay/` (`:10-13`), runs one uvicorn factory worker (`:36`); tests in `tests/`, config `pytest.ini` (`testpaths = tests`, `pythonpath = .`).
- README documents `python -m pytest` (`:287-288`) and Docker build/run (`:294-301`).

Citations: `monolith/relay/README.md:1-19`, `monolith/relay/README.md:20-77`, `monolith/relay/README.md:287-301`, `monolith/relay/relay/app.py:152`, `monolith/relay/relay/app.py:205`, `monolith/relay/relay/app.py:278`, `monolith/relay/Dockerfile:2-36`, `monolith/relay/pytest.ini:2-3`

## Connected to

- **owns:** the mail relay service, its request contract, templates/limits/registry and container image
- **owned-by:** repository root (product, frozen path); independent service code
- **joins:** `desktop-app` and monolith installs (hold install id + per-install HMAC secret, call the relay); operator deployment docs
- **looks-like-but-is-not:** the product API (`monolith/application/`) — separate service; not the Brevo SMTP provider itself; not `monolith/deploy/` production compose (relay ships from its own Dockerfile)

## If you change this

- **Hits:** relay tests (`monolith/relay/tests`) and `README.md` contract; HMAC canonicalization, nonce/limits and templates; Docker image. A request/response change also hits calling clients in desktop/product mail code if contracts change.
- **Does not hit:** product backend tests (separate package), `landing/`, `monolith/deploy/` compose files; there is no root CI job for the relay today, so do not assume CI catches a regression.

## Surfaces

| Surface | Role |
|---|---|
| desktop app and monolith installs | send signed template requests |
| Brevo SMTP | receives rendered messages |
| operator | configures env/state dir and runs the container |
| relay pytest suite | verifies canonical signing, limits, templates, config |

## See

- Source: `monolith/relay/relay/app.py`
- Contract: `monolith/relay/CONTEXT.md`
- Detail: `monolith/relay/README.md`
