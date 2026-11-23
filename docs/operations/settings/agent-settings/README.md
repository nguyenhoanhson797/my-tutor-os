# Agent settings screenshots

Captures of `/settings/agent` from the BYOK work (PR #19), taken in the running app with a local stub API answering `/api/**`: signed-in owner, one saved key, agent off. The page, layout and copy are real; the data is not, so the masked key is stub metadata rather than a stored credential.

| File | Shows |
|---|---|
| `01-desktop.png` | Agent off, provider/model, empty key field |
| `02-desktop-key.png` | Saved key masked to `•••• •••• •••• 9f3a`, replace/remove |
| `03-desktop-limits.png` | Spend limits at 1440 |
| `04-mobile.png` | Agent-off banner and provider/model at 390 px |
| `05-mobile-key.png` | Masked key with the test button waiting |
| `06-mobile-member-caps.png` | Member caps read-only at 390 px |

## Two images are accepted-stale

`03-desktop-limits.png` and `06-mobile-member-caps.png` were captured before `bb97e80` reworded the caps copy. They show "Caps are saved now; turns are not capped yet" and "Per-member caps are set by the platform…".

The page now says the saved values are not applied to turns, that today's caps come from the deployment configuration, and that per-member caps come from that configuration too. The other four images match the code.

Recapturing was declined as not worth a dev-server window (#37). If these are refreshed later, capture them at the then-current `main` with the stub API on 8001 and check the printed copy mentions "Deployment" before committing.

## Known gap in these images

The settings rail beside the translated page is English. That is not this page: the settings registry carries `{en, zh}` label maps, so every other locale falls back to English — tracked in #34.
