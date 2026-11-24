# MyTutorOS — Agent-Native Architecture

## Overview

MyTutorOS is an **agent-native** intelligent learning companion organized
around a two-layer plugin model — single-shot **Tools** invoked by the
LLM, and multi-stage **Capabilities** that take over a turn — exposed
through three entry points: CLI, WebSocket API, and Python SDK. All three
enter the durable turn application service before the shared turn engine
routes a normalized context to the selected capability.

## Architecture

```
Entry Points:  CLI (Typer)  |  WebSocket /ws  |  Python SDK
                    ↓                   ↓                   ↓
              ┌─────────────────────────────────────────────────┐
              │          TurnApplicationService                 │
              │   persists, coordinates, and replays turns      │
              └──────────────────────┬──────────────────────────┘
                                     ↓
              ┌─────────────────────────────────────────────────┐
              │       TurnEngine → ChatOrchestrator              │
              │   routes UnifiedContext → selected Capability    │
              │   (defaults to `chat`)                           │
              └──────────┬──────────────┬───────────────────────┘
                         │              │
              ┌──────────▼──┐  ┌────────▼──────────┐
              │ ToolRegistry │  │ CapabilityRegistry │
              │  (Level 1)   │  │   (Level 2)        │
              └──────────────┘  └────────────────────┘
```

`TurnApplicationService` owns durable turn state and replay through the
session store and runtime coordinator. Each execution uses a per-turn
`StreamBus`; the orchestrator emits events, the turn runtime persists them,
and adapters replay them to consumers. Runtime settings live in
`data/user/settings/*.json` — project-root `.env` files are intentionally
ignored.

### Level 1 — Tools

Single-function tools the LLM picks on demand. Eight user-toggleable tools
surface in `/settings/tools`:

| Tool                 | Description                                   |
| -------------------- | --------------------------------------------- |
| `brainstorm`         | Breadth-first idea exploration with rationale |
| `web_search`         | Web search with citations                     |
| `paper_search`       | arXiv preprint search                         |
| `zotero_search`      | Search a configured Zotero library            |
| `reason`             | Dedicated deep-reasoning LLM call             |
| `geogebra_analysis`  | Analyze math images into GeoGebra commands    |
| `imagegen`           | Generate images                               |
| `videogen`           | Generate videos                               |

`USER_TOGGLEABLE_TOOL_NAMES` in `mytutoros/tools/builtin/__init__.py` is the
authoritative toggle list. Other built-ins are **context-gated** or
capability-owned: `CONFIGURABLE_BUILTIN_TOOL_NAMES` declares the context-gated
surface, while `mytutoros/agents/_shared/tool_composition.py` owns the mount
rules (`ToolMountFlags`) and the always-available workspace tools. Examples
include `rag`, memory and notebook tools, `read_skill`, deferred MCP/CLI tools,
`exec`, `ask_user`, and mastery navigation. `--tool` selects from the
user-toggleable whitelist; it does not bypass context or capability gates.

### Level 2 — Capabilities

Multi-stage pipelines that own the turn:

| Capability       | Stages                                                |
| ---------------- | ----------------------------------------------------- |
| `chat`           | exploring → responding (single agentic loop, default) |
| `ask_questions`  | responding (chat loop forced through `ask_user`)      |
| `deep_solve`     | responding (chat loop + solve planning tools)         |
| `deep_question`  | ideation → generation                                 |
| `deep_research`  | rephrasing → decomposing → researching → reporting    |
| `visualize`      | analyzing → generating → reviewing (SVG / Chart.js / Mermaid / HTML; or routes to Manim sub-stages via `render_type`) |
| `math_animator`  | concept_analysis → concept_design → code_generation → code_retry → summary → render_output |
| `mastery_path`   | responding (Guided Learning — chat loop + mastery tools, gated per topic type) |
| `immersive_reading` | responding (document- or timestamp-grounded media reading loop) |
| `video_lesson`   | code_generation → render_check → render_output (Remotion lesson played live in the browser, with TTS narration) |

All capabilities converge on `emit_capability_result()` in
`mytutoros/capabilities/_shared.py` so every turn emits the same envelope
(response payload + `cost_summary` from `UsageTracker`). Status copy and
prompts are i18n'd via `capabilities/prompts/{en,zh}/<name>.yaml`.

## CLI Usage

```bash
# Install from the current dev source checkout
python -m pip install -r requirements/full.txt
python -m pip install -e . --no-deps

# Alternative in 1.7.0: choose one in a separate wheel environment
python -m pip install "mytutoros[full]"  # Full app, CLI + Web/API
python -m pip install mytutoros         # Core CLI/SDK (chat + ask_questions)
python -m pip install mytutoros-cli     # Compatibility alias for core

# Run any capability
mytutoros run chat "Explain Fourier transform"
mytutoros run deep_solve "Solve x^2=4" --kb my-kb
mytutoros run visualize "Animate sine wave" --config render_mode=manim_video

# Interactive REPL
mytutoros chat
# (inside the REPL: /regenerate or /retry re-runs the last user message)

# Partners (IM-connected companions)
mytutoros partner list

# Knowledge bases, memory, server
mytutoros kb list
mytutoros kb create my-kb --doc textbook.pdf
mytutoros memory show
mytutoros serve --port 8001       # API server only
mytutoros start                   # backend + frontend together
```

Examples beyond core require their owning modules; use `mytutoros module list`
to inspect installed/enabled/ready states and `mytutoros plugin list` to discover
registered capabilities and tools. Source Web startup also needs Node.js 22 LTS
and `npm ci --legacy-peer-deps` in `web/`. CLI-only source users can skip frontend
setup, but still need the full Python dependencies. Follow
[Agent Setup](docs-for-user/AGENT_SETUP.md) for credentials and verification.

## Key Files

| Path                                       | Purpose                              |
| ------------------------------------------ | ------------------------------------ |
| `mytutoros/runtime/orchestrator.py`        | `ChatOrchestrator` — unified entry   |
| `mytutoros/runtime/launcher.py`            | Backend + frontend lifecycle / port discovery |
| `mytutoros/runtime/registry/`              | Tool + Capability registries         |
| `mytutoros/runtime/bootstrap/builtin_capabilities.py` | Built-in capability class paths |
| `mytutoros/services/config/runtime_settings.py` | JSON settings + process-env overrides |
| `mytutoros/services/subagent/`             | Local/remote agent connectors; register each backend in `registry.py` and its model options in `models.py` (Grok CLI uses native `streaming-json`) |
| `mytutoros/core/stream.py`, `mytutoros/runtime/stream_bus.py` | StreamEvent protocol + async fan-out |
| `mytutoros/core/tool_protocol.py`          | `BaseTool` + `ToolDefinition`         |
| `mytutoros/core/capability_protocol.py`    | `TurnCapability` + `CapabilityManifest` |
| `mytutoros/core/context.py`                | `UnifiedContext` dataclass            |
| `mytutoros/tools/builtin/__init__.py`      | All built-in tool wrappers           |
| `mytutoros/capabilities/`                  | Built-in capability implementations  |
| `mytutoros/app.py`                         | `MyTutorOSApp` — Python SDK facade    |
| `mytutoros_cli/main.py`                    | Typer CLI entry point                |
| `mytutoros/api/routers/unified_ws.py`      | Unified WebSocket endpoint           |

## Dependency Layers

The 1.7.0 layout is modular; 1.6.15 and earlier packages use the
previous layout. Core owns the CLI, SDK and shared runtime; feature wheels must
match its version. `mytutoros-cli` is a metadata-only compatibility alias.
For development, use source or [local wheels](docs-for-dev/MODULES.md).

Module manifests own dependency groups; generated requirements files support
source, Docker and CI installs. `pyproject.toml` stores extra templates under
`tool.mytutoros.optional-dependencies`; `build_metadata.py` resolves same-version
wheel pins. Source checkouts expose all modules and install external dependencies
through `requirements/full.txt`, followed by `pip install -e . --no-deps`.
Use the source helper for optional extras rather than installing feature wheels
over the checkout:

```bash
python scripts/install_extras.py partners       # Partner channel SDKs
python scripts/install_extras.py matrix         # Matrix channel without E2EE/libolm
python scripts/install_extras.py matrix-e2e     # Matrix with end-to-end encryption
python scripts/install_extras.py math-animator  # Manim; also needs system LaTeX/ffmpeg
python scripts/install_extras.py dev            # Test / lint tooling
python scripts/install_extras.py all            # Full + Manim + dev dependencies
```

Stop MyTutorOS before module changes. Source supports `module enable/disable`;
wheel environments also support `module install/uninstall`. Upgrading a legacy
`mytutoros-cli` installation requires uninstalling it before installing the new
packages, preserving the same `MYTUTOROS_HOME`; see the setup guide. Validate
with `python -m pip check`, `mytutoros module list`, and the setup readiness checks.

## Local product
- To run the local product use `pwsh monolith/runtime/mtos.ps1 start` (`status` / `stop`).
- After pulling backend changes, run `pwsh monolith/runtime/mtos.ps1 restart`: it reloads only the API and worker on the checked-out code. `start` leaves running processes alone, so it would keep serving the old code.
- Do not start the API, worker or web by hand: the worker needs the agent gateway and the web needs `--webpack`.
- Never print values from `platform.env`.
