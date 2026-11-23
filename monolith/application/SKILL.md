---
name: mytutoros-cli
description: Configure, manage, and use MyTutorOS through its CLI, including capabilities, knowledge bases, partners, memory, sessions, notebooks, providers, skills, and the server or Web app.
---

# MyTutorOS CLI Skill

> Teach your AI agent to configure, manage, and use MyTutorOS — an intelligent learning platform — entirely through the command line.

## When to Use

Use this skill when the user wants to:
- Set up or configure MyTutorOS
- Diagnose problems in an existing MyTutorOS installation
- Chat with MyTutorOS or run a capability (deep solve, quiz generation, deep research, visualize, math animation, mastery path)
- Create, manage, or search knowledge bases
- Create, manage, or run Partners (IM-connected companions)
- Search, install, or manage skills from a hub (EduHub or ClawHub)
- Inspect or maintain interactive Books
- View or manage learning memory, sessions, or notebooks
- Start the MyTutorOS API server or the full Web app

## Prerequisites

- Python 3.11–3.14
- For the 1.7.0 modular release, `pip install "mytutoros[full]"` installs the packaged Web app; bare `mytutoros` (or the `mytutoros-cli` compatibility alias) installs core CLI/SDK only. For development, use source or local wheels. Source installs require `pip install -r requirements/full.txt` followed by `pip install -e . --no-deps`; add Node.js 22 LTS and `npm ci --legacy-peer-deps` in `web/` for the Web UI. See the setup guide for upgrading from 1.6.15 without changing the runtime home.
- Run `mytutoros init` for first-time interactive setup. It walks a guided wizard (ports → LLM → embedding → search → review) and writes the same settings as the Web Settings page under `data/user/settings`. Add `--cli` to skip the ports step for CLI-only use, or `--home <path>` to target a specific workspace.

## Agent Setup

When the user asks you to install, configure, or troubleshoot MyTutorOS, follow
[docs-for-user/AGENT_SETUP.md](docs-for-user/AGENT_SETUP.md). It covers cloning,
environment preparation, credential sources, optional RAG/search, startup,
and verification, plus a [troubleshooting approach](docs-for-user/AGENT_SETUP.md#6-troubleshooting)
for existing installations. Read it before changing settings; reuse existing checkouts
and preserve the user's files. Keep `MYTUTOROS_HOME` consistent for all commands.

```bash
mytutoros init --non-interactive          # Create missing defaults; no model selected
mytutoros config providers               # Discover supported providers as JSON
mytutoros config apply setup.json --check # Validate without settings writes/network
mytutoros config apply setup.json         # Apply complete setup profiles from JSON
mytutoros config show                    # Inspect configuration with credentials redacted
mytutoros doctor --format json           # Check local readiness
mytutoros doctor --online --format json  # Small live LLM request (provider usage)
```

Use the guide's setup JSON schema, with `api_key_env` referencing a credential
in the CLI process's environment. Never print keys or place literal keys in
the setup JSON. For missing credentials/model choices, ask the user for the
source/selection; continue independent preparation. Use the installed CLI's
`--help` to confirm commands when working with an older release. Saving settings
is not proof of readiness: report actual verification and any unfinished step.

## Commands

Examples below cover the full installation and optional add-ons. Core provides
`chat` and `ask_questions`; other capabilities and resource commands require
their owning modules. Check `mytutoros module list` for installed/enabled/ready
states and `mytutoros plugin list` for registered capabilities and tools. Stop
MyTutorOS before changing modules. Source checkouts use `module enable/disable`
and `python scripts/install_extras.py <extra>` for optional dependencies;
wheel installations also support `module install/uninstall`. For local builds,
pass `--wheelhouse /path/to/wheels` to `module install` (see [Modules](docs-for-dev/MODULES.md)).

### Chat & Capabilities

```bash
# Interactive REPL
mytutoros chat
mytutoros chat --capability deep_solve --kb my-kb --tool web_search

# One-shot capability execution
mytutoros run chat "Explain Fourier transform"
mytutoros run deep_solve "Solve x^2 = 4" --kb textbook
mytutoros run deep_question "Linear algebra" --config num_questions=5
mytutoros run deep_research "Attention mechanisms" --kb papers --config mode=report --config depth=standard
mytutoros run visualize "Plot the unit circle"
mytutoros run math_animator "Visualize a Fourier series"

# Capabilities accepted by `run` / `chat -c`:
# Discover current capabilities and tool availability with `mytutoros plugin list`.

# Options for `run`:
#   --session <id>         Resume existing session
#   --tool/-t <name>       Enable tool (repeatable)
#   --kb <name>            Knowledge base (repeatable)
#   --notebook-ref <ref>   Notebook reference, "<notebook_id>:<rec1>,<rec2>" (repeatable)
#   --history-ref <id>     Referenced session id (repeatable)
#   --language/-l <code>   Response language (default: en)
#   --config <key=value>   Capability config (repeatable)
#   --config-json <json>   Capability config as JSON
#   --format/-f <fmt>      Output format: rich | json (default: rich)
```

`mytutoros chat` accepts the same `--session / --tool / --kb / --notebook-ref / --history-ref / --language / --config / --config-json` options, plus `--capability/-c <name>` to set the initial capability.

**Tools** for `--tool` / `-t`: user-toggleable tools are `brainstorm`, `web_search`, `paper_search`, `zotero_search`, `reason`, `geogebra_analysis`, `imagegen`, and `videogen`. Context-gated tools (`rag`, `exec`, memory, notebook, …) mount according to context/capability rules; `--tool` does not bypass those rules. Mount a knowledge base with `--kb` for RAG; Knowledge Frontier also needs the research module. Run `mytutoros plugin list` for the registered set.

### Knowledge Bases

```bash
mytutoros kb list [--format rich|json]              # List all knowledge bases
mytutoros kb info <name>                            # Show knowledge base details (JSON)
mytutoros kb create <name> --doc file.pdf           # Create from documents (--doc/-d repeatable)
mytutoros kb create <name> --docs-dir ./papers      # ...or from a directory of documents
mytutoros kb add <name> --doc more.pdf              # Add documents incrementally
mytutoros kb search <name> "query text" [--mode hybrid] [--format rich|json]
mytutoros kb eval <name> --dataset qa.jsonl [--top-k 5] [--mode hybrid] [--save report.json]
#   Scores retrieval quality against a QA set (JSONL: {"query": ..., "gold": [...]});
#   reports Recall@k / Precision@k / nDCG@k / MRR / MAP / Hit@k per case and averaged.
mytutoros kb set-default <name>                     # Set as default KB
mytutoros kb delete <name> [--force]                # Delete a knowledge base
```

### Partners

Partners are IM-connected learning companions (the former "TutorBot").

```bash
mytutoros partner list                              # List all partners
mytutoros partner create <id> -n "My Tutor"         # Create and start a new partner
#   -n/--name <text>   Display name
#   -s/--soul <md>     Soul markdown (the persona)
#   -m/--model <id>    Model override
mytutoros partner start <id>                        # Start a partner
mytutoros partner stop <id>                         # Stop a running partner
```

### Skills

Install and manage skills, including packages from EduHub and ClawHub.
Hub refs use `<hub>:<slug>[@version]` (the hub prefix defaults to `eduhub`).

```bash
mytutoros skill search "flashcards" [--hub clawhub] [--limit 10]
mytutoros skill install clawhub:some-skill[@1.2.0] [--name local-name] [--force] [--allow-unverified]
mytutoros skill list                                # List local skills (with hub provenance)
mytutoros skill remove <name>                       # Remove a user-layer skill
```

### Books

Maintenance commands for the BookEngine (authoring/reading is via the Web app).

```bash
mytutoros book list                                 # List all books (flags stale pages)
mytutoros book health <book_id>                     # Inspect KB drift + log.md health
mytutoros book refresh-fingerprints <book_id>       # Re-snapshot KB fingerprints
```

### Memory

```bash
mytutoros memory show [<target>]    # target: L3 (all global docs, default) | L2 (all surfaces) | a doc name (e.g. profile, chat)
mytutoros memory clear [<target>]   # target: all (default) | trace (all L1) | a surface name (clears that surface's L1)
#   --force/-f   Skip confirmation
```

### Sessions

```bash
mytutoros session list [--limit 20]                 # List sessions
mytutoros session show <id> [--format rich|json]    # View session messages
mytutoros session open <id>                         # Resume session in the REPL
mytutoros session rename <id> --title "..."         # Rename a session
mytutoros session delete <id>                       # Delete a session
```

### Notebooks

```bash
mytutoros notebook list                             # List notebooks
mytutoros notebook create <name> [--description "..."]
mytutoros notebook show <notebook_id> [--format rich|json]
mytutoros notebook add-md <notebook_id> <file.md> [--title "..."] [--type chat|question|research|solve]
mytutoros notebook replace-md <notebook_id> <record_id> <file.md>
mytutoros notebook remove-record <notebook_id> <record_id>
```

### Providers

```bash
mytutoros provider login openai-codex               # OAuth login for OpenAI Codex
mytutoros provider login github-copilot             # Sign in through GitHub device flow
mytutoros provider login codebuddy                  # Validate CodeBuddy SDK login / open login
```

### System

```bash
mytutoros config show [--home <path>]               # Print resolved configuration (redacted)
mytutoros config providers                          # Supported setup providers as JSON
mytutoros config apply <file.json> [--check] [--home <path>] # Apply/validate setup JSON
mytutoros plugin list                               # List registered tools and capabilities
mytutoros plugin info <name>                         # Show a tool/capability's schema + availability
mytutoros module list                               # Inspect installed / enabled / ready states
mytutoros serve [--host 0.0.0.0] [--port 8001] [--reload]   # Start the API server
mytutoros start [--home <path>] [--detach] [--no-browser] # Launch backend + frontend
mytutoros stop [--home <path>]                      # Stop a detached launcher
mytutoros init [--cli] [--home <path>] [--non-interactive] # Wizard or missing defaults
mytutoros doctor [--online] [--format json]         # Local readiness / optional live LLM probe
```

## REPL Slash Commands

Inside `mytutoros chat`, use these:

| Command | Effect |
|:---|:---|
| `/quit` | Exit REPL |
| `/session` | Show current session id |
| `/status` | Print the current REPL state |
| `/new` or `/clear` | Start a new session context |
| `/regenerate` or `/retry` | Re-run the last user message |
| `/tool on\|off <name>` | Toggle a tool |
| `/cap <name>` | Switch capability |
| `/kb <name>\|none` | Set or clear knowledge base |
| `/history add <id>` / `/history clear` | Manage history references |
| `/notebook add <ref>` / `/notebook clear` | Manage notebook references |
| `/show last\|<n>` | Expand a captured tool result or thinking block |
| `/refs` | Show all active references |
| `/config show\|set\|clear` | Manage capability config |

## Typical Workflows

**First-time source setup (after preparing the environment in the setup guide):**
```bash
cd MyTutorOS
python -m pip install -r requirements/full.txt
python -m pip install -e . --no-deps
python -m pip check
mytutoros module list
mytutoros init        # Interactive guided setup (add --cli for CLI-only)
```

For the Web UI, install Node.js 22 LTS and run `npm ci --legacy-peer-deps`
in `web/` before starting. CLI-only users can skip frontend setup. Follow the
setup guide's readiness checks; initialization alone does not verify the model.

**Daily learning:**
```bash
mytutoros chat --kb textbook --tool web_search
```

**Build a knowledge base from documents:**
```bash
mytutoros kb create physics --doc ch1.pdf --doc ch2.pdf
mytutoros run chat "Explain Newton's third law" --kb physics
```

**Generate quiz questions:**
```bash
mytutoros run deep_question "Thermodynamics" --kb physics --config num_questions=5
```

**Run the full Web app locally:**
```bash
mytutoros start       # backend + frontend; Ctrl+C to stop
```
