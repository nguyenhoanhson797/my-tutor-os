# Human setup for the portfolio store

The fresh portfolio store is created and its picture is drafted. Three human actions
(approve the pack, approve the picture, grant the first seat) plus opening the session are
required by design. The easiest path is to double-click `docs\portfolio\human-approve.cmd`;
it runs the four commands below. You can inspect it first.

```powershell
cd C:\Users\LENOVO\Desktop\my-tutor-os

# Role-mode store: do NOT pass --actor. Run these in an interactive terminal.
rail approve pack:portfolio --confirm "APPROVE pack:portfolio" --confirmer "LENOVO"

rail approve charter --confirm "APPROVE charter" --confirmer "LENOVO"

rail seat grant portfolio-lead --role portfolio-lead --anchor project --key portfolio-seat-lead-2026-11-17

# Run this without a pipe so the terminal stays the human channel; copy the
# returned token into the JSON file the agent reads.
rail seat open portfolio-lead --print-env --ttl-hours 24
```

The script `human-approve.ps1` does the same steps. It also runs
`rail ops upgrade --confirm "UPGRADE store"` and `rail ops adapters render` first; both need
the interactive terminal, and the upgrade is recommended rather than a schema migration.
It skips the approvals when they are already recorded and captures the seat token with
`open_seat.py`, which runs the command in a pseudo-terminal and writes the token outside the
repository, so the pipe is not needed.

What each step does:

1. Approves the built-in `portfolio` pack snapshot.
2. Approves the new master picture (goal, vision, four scopes, won'ts, charter gates).
3. Creates the first human grant; the store is role-mode and has no seats until this runs.
4. Opens a 24-hour `portfolio-lead` session and writes the JSON result, including the
   one-time token, outside the repository.

After that, the agent can add the three components, their slices, the contract notes and the
cutover release with the seat session. Do not commit or paste the token anywhere else.

To check the result:

```powershell
rail gate
rail seat list
rail overview
```

Once the token file exists, the agent runs `docs/portfolio/bootstrap.ps1` with the seat
session, then `rail ops adapters render` to refresh the root agent files. Do not paste the
token into chat or commit it.
