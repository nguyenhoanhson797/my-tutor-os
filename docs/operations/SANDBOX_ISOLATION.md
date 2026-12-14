# Sandbox isolation and connected-KB secrets

Audit #58 moved every connected knowledge base's credential (`api_key`, and
IMA's `client_id`) out of the workspace row and into the owner-private secrets
tree:

`data/system/user-secrets/<owner>/private/knowledge-bases/<ref>.json`

The row - the owner's and any partner copy - keeps only `{"owner": ..., "ref":
...}`. The file is plain JSON with mode 0600 (directory 0700 where the OS has
POSIX modes). That protects one OS account from another; it is **not** a wall
between the owner and code running as the owner. What follows defines which
shape you are running and what it guarantees.

## Shapes

| Shape | What runs agent code | Partner exec | The record |
|---|---|---|---|
| Single-user local, authentication off, `MYTUTOROS_SANDBOX_ALLOW_SUBPROCESS=1` | a child process of the app, as the owner's OS account | allowed | readable by the agent - accepted, see below |
| Multi-user, sandbox runner (`MYTUTOROS_SANDBOX_RUNNER_URL`) | the runner sidecar, SYSTEM isolation | allowed | not mounted into the runner |
| Multi-user, bare-metal Linux with `bwrap` | bwrap mount namespace, SYSTEM isolation | allowed | not mounted into the namespace |
| Multi-user, no OS isolation (APPLICATION) | - | **refused** | unreachable from a partner turn because no exec runs |

### Single-user local installs

When authentication is off and only the subprocess fallback is available, the
agent already runs as the owner's OS account. It can read the owner's own
secret store, exactly as it can read the owner's other files. Mode 0600 protects
other OS accounts, not the owner's own agents. Do not treat that machine as
multi-user, and do not share the OS account.

### Multi-user deployments

Multi-user deployments require OS isolation: the runner sidecar, or bwrap on
bare-metal Linux. With only APPLICATION isolation (the subprocess fallback) a
partner turn is refused exec, and the refusal names
`MYTUTOROS_SANDBOX_RUNNER_URL` and `MYTUTOROS_SANDBOX_ALLOW_SUBPROCESS`. The
partner keeps working without exec. `MYTUTOROS_SANDBOX_ALLOW_SUBPROCESS=1` is a
local-development escape hatch, not a multi-user setting.

**Warning - `MYTUTOROS_WORKSPACE_HOST`.** The Compose runner mounts
`${MYTUTOROS_WORKSPACE_HOST:-./data/user/workspace}` at `/workspace` read-only,
plus its `outputs/` writable. Setting `MYTUTOROS_WORKSPACE_HOST=./data` to make
workspace files visible therefore mounts **all of `data`, including
`data/system/user-secrets`,** into the runner at `/workspace`. That defeats the
isolation argument for the runner shape. Keep the default (a workspace folder),
never the data root.

## Upgrades and residue

Startup migrates the admin's and every user's pre-upgrade inline rows into the
owner-private store. Partner copies are rewritten by `ensure_partner_workspace`
at the first statement of a partner turn, before either turn executor runs; a
dormant partner copy is cleaned on its first turn. `mytutoros doctor` reports
any inline row that remains, naming the file and never the value, and restarts
the startup migration path when it can.

## Status and successor

- **Audit #58:** closed for the isolated shapes (runner, bwrap). For the
  no-isolation shape, this change closes the multi-user half: a partner turn
  cannot run exec without isolation, so the record is unreachable from it. It
  remains open by design only on the explicit single-user AUTH-off local
  install, where the agent runs as the owner.
- **Successor:** `PUT /knowledge-bases/{name}/config` has no admin gate, unlike
  its sibling RAG pipeline routes. It merges into the caller's own KB root, so
  a partner cannot write the owner's row; the missing gate is pre-existing and
  is tracked separately, not in the #58 fix.
