# Archive

Historical material moved out of the active hub. Nothing here is imported by the three
service repositories or by the master Context Rail store.

| Path | What it is | Why it is here |
|---|---|---|
| `context-rail-basic/` | The old basic Context Rail store (61 items and records) | Replaced by the master `portfolio` store; kept read-only |
| `domain-ui-plan/` | The 2026-11-05 mockup-based UI plan and wireframes | Superseded by the FE design system and the implemented web app |
| `handoffs/` | The 2026-11-12 agentic UX/UI review and mockup | Completed handoff |
| `superpowers/`, `ui-audit-redesign/`, `zcode/`, `factory/` | Local agent sessions, design captures and tool scratch | Git-ignored local history, not product source |

Read the archived store explicitly:

```powershell
rail --store archive/context-rail-basic overview
rail --store archive/context-rail-basic read status
```

Dated records may still name paths from before the 2026-11-19 reorganize, such as
`application/`, `deploy/`, `runtime/`, `check/` or `context-rail-basic/`. Those names are
preserved as history; the current paths are in the root `README.md`.
