# monolith/relay — mail relay service contract

**Job:** Standalone FastAPI mail relay that turns three fixed identity-mail templates
(`verification`, `recovery`, `already_registered`) into Brevo SMTP messages for desktop and
monolith installs.

## Inputs

- `monolith/relay/README.md`
- `monolith/relay/relay/app.py`
- `monolith/relay/relay/canonical.py`
- `monolith/relay/requirements.txt`
- `monolith/relay/requirements-dev.txt`
- `monolith/relay/pytest.ini`
- `monolith/relay/Dockerfile`

## Rules

- It is not an open relay: callers cannot choose sender, subject, body or recipient domain;
  templates render server-side. Every request is signed (`X-Relay-Signature` HMAC-SHA256 over
  the canonical six-field body); nonces are single-use; per-install, per-recipient, per-IP and
  global limits apply; body capped at 4 KiB.
- Install registry (listed or first-run registration) and nonce cache/limits live in process
  memory; the Docker image runs exactly one uvicorn worker with a writable state directory.
- The Brevo key lives only in this service's environment, never in the product repo
  `platform.env` or desktop.
- `README.md` is the request/response contract; keep it and `relay/` in sync.

## Check

From `monolith/relay`: `python -m pip install -r requirements-dev.txt` once, then
`python -m pytest` (`pytest.ini` sets `testpaths = tests`). There is no root CI job for this
service today — record it as a check gap; run it locally whenever `monolith/relay/` changes.
