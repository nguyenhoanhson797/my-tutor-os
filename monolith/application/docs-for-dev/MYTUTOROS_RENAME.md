# DeepTutor → MyTutorOS rename

The product, Python packages, CLI, environment variables and web code use the
name MyTutorOS. Names below were kept on purpose.

## Renamed

| Was | Now |
| --- | --- |
| `deeptutor/`, `deeptutor_cli/`, `deeptutor_web/` | `mytutoros/`, `mytutoros_cli/`, `mytutoros_web/` |
| `deeptutor` command, `deeptutor-*` distributions | `mytutoros`, `mytutoros-*` |
| `DEEPTUTOR_*` environment variables | `MYTUTOROS_*` |
| `deeptutor.*` browser storage keys and events | `mytutoros.*` |
| UI copy in all seven locales | MyTutorOS |

After pulling this change, run `python -m pip install -e . --no-deps` once so
the editable install registers `mytutoros`, and uninstall the old `deeptutor`
distribution.

## Legacy environment variables

`mytutoros/__init__.py` (Python) and `web/next.config.js` (Node) copy every
`DEEPTUTOR_*` variable to its `MYTUTOROS_*` name when the new one is unset. An
explicit `MYTUTOROS_*` value always wins. Existing `.env` files and
deployments keep working. Docker Compose `${...}` substitution happens before
either process starts, so rename those host variables in the deploy
environment.

## Kept as DeepTutor

- **Upstream references:** `HKUDS/DeepTutor` GitHub URLs, `deeptutor.info`
  domains, `ghcr.io/hkuds/deeptutor` images, star-history badges, and the
  update checker's release URLs. They point at resources the upstream project
  owns.
- **Ownership notices:** copyright and attribution lines, `LICENSE`, and
  everything under `refs/`.
- **Data already on disk:** the `.deeptutor` folder inside workspaces, the
  `deeptutor_state` Docker volume and the `deeptutor-state.tar.age` backup
  name. Renaming them would make existing memory data, volumes and backups
  invisible to the new code. Migrate them deliberately, with a copy step, if
  you want them renamed.
- **Records:** private work record: `docs/superpowers/**`, `deploy/rehearsal/**`, logs, and
  `tests/fixtures/**`.

## One-time effects

- Saved browser preferences (language, sidebar state, code-block settings) reset
  once because the storage keys changed.
- The `dt_token` auth cookie keeps its name (it is an abbreviation, not the full
  product name), so signed-in users stay signed in.
- The version and update checks still query upstream releases. They do not know
  about MyTutorOS releases until you publish your own.
