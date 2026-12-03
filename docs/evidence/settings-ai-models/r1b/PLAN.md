# R1b evidence plan — provider profiles on AI & Models

Scope: the owner's R1b done-means (item 116). This file fixes the exact states, viewports and
file names **before** the capture, so the screenshots can be checked against the requirement
instead of against whatever the screen happened to show.

All shots wait for the Postgres slot and the rail/editor slice: the profile routes and the turn
path are verified against Postgres first, and these captures are taken on the running product
(`pwsh monolith/runtime/mtos.ps1 start`), never on a mock.

## Preconditions

- Fresh account, verified and signed in, on `/settings/ai-models`.
- The agent may stay off (the page works while `PLATFORM_AGENT_ENABLED` is false); do not turn it
  on just for evidence.
- Wipe the account's profiles first (`GET /api/v1/agent/providers` is empty), so the empty state
  is real.
- Create two profiles **through the create form** so the shots prove the flow:
  1. `Work gateway` - URL `https://api.openai.com/v1`, models `gpt-4.1-mini` and `gpt-4.1`.
  2. `Team gateway` - URL `https://openrouter.ai/api/v1`, model `anthropic/claude-sonnet-4.5`.
- Base URLs must be public HTTPS: `network_guard` rejects loopback and private addresses, so a
  profile cannot name `http://127.0.0.1:11434/v1`. Local Ollama remains available through the
  catalog provider path; a loopback exception for personal profiles is a follow-up, not this
  slice.
- Save one key on `Work gateway` (a synthetic value, never a real key). The screen must show only
  `has_key`/last4 afterwards.
- Save `Work gateway` as the tutor choice, with `gpt-4.1-mini` as the default model.
- Leave the detected CLI rows in their normal state (whatever this machine detects). If no CLI is
  installed, the rail still shows the API provider row; say so in the report.

## Capture mechanics

- Headless Chromium through the existing Playwright scripts (`D:\temp\shots-auth.mjs` /
  `D:\temp\shots.mjs` pattern: signup + Mailpit verify + login).
- One fresh browser context per viewport group; no cookies carried between groups.
- Viewports: **1440 × 900** and **390 × 844**, `deviceScaleFactor: 1`.
- Hide `nextjs-portal` and the dev overlay. No zoom, no browser chrome.
- Save under `docs/evidence/settings-ai-models/r1b/`.
- Every image is viewed before it is attached to the report; a shot that does not prove its
  checklist item is retaken, not attached.

## Shots and what each must prove

### Desktop (1440 × 900)

| File | State | Must show |
| --- | --- | --- |
| `01-empty-rail-1440.png` | No profiles | The **first** rail card is the always-open create-provider form (name + URL + create), not a profile. The API provider and detected engines follow it. Nothing is cut off. |
| `02-create-form-1440.png` | Form filled for `Work gateway` | The create form is still the first card; the entered name and URL are readable; the create action is enabled. |
| `03-rail-created-1440.png` | Two saved profiles | `Work gateway` and `Team gateway` each have **their own named card**; the always-open create form is still first. The saved tutor (`Work gateway`) carries the active dot. Card rows stay compact (glyph, name, dot/switch), with status/notes only in the detail pane. |
| `04-detail-info-1440.png` | `Work gateway` selected | Detail pane shows the **Provider info** section: name, URL, key state as `Key saved ····1234` (never a key), rotate/save controls. The **Models** heading is visible at the bottom of the same pane. |
| `05-detail-models-1440.png` | Models section | The configured model (`gpt-4.1-mini`) editor is open showing all six fields: model id (`gpt-4.1-mini`), display name (`GPT 4.1 mini`), context window (`128000`), max output tokens (`4096`), multimodality (on), reasoning effort (`high`), extra params JSON (`{"temperature": 0.2}`). The JSON editor is readable and not clipped. The other model (`gpt-4.1`) is listed immediately above this card; its row is the one visible at the bottom of 04. |
| `06-tutor-choices-1440.png` | Tutor picker on the profile | The tutor section shows `gpt-4.1-mini` as the saved default, labelled `GPT 4.1 mini` in the select. The picker holds every model of the profile (asserted by the workspace test and by the capture's option-value check); a native select popup is OS-rendered and is not relied on in the image. |
| `07-delete-blocked-1440.png` | Delete while the tutor uses it | The refusal is visible and names the tutor choice (e.g. "The tutor backend uses this profile. Change the tutor's provider first."). The profile is **still in the rail** after the refusal (no auto-reset). |

### Mobile (390 × 844)

| File | State | Must show |
| --- | --- | --- |
| `08-empty-rail-390.png` | No profiles | The create form is the first card and fits the width; no horizontal scroll or clipped labels. |
| `09-rail-created-390.png` | Two saved profiles | Named cards stack cleanly; the active dot is visible; the create form remains first. |
| `10-detail-info-390.png` | `Work gateway` selected | The provider-info section stacks full width; name, URL and key state are readable; the section header and save action are reachable without horizontal scroll. |
| `11-detail-models-390.png` | Models section | The model editor stacks full width; context window, max output, multimodal, reasoning effort and the extra-params JSON are all readable. The JSON field wraps or scrolls inside its own box; the page itself does not scroll sideways. |

## What must not appear in any shot

- Any API key value, sealed ciphertext, or `key_ciphertext`; only last4/`has_key` metadata.
- Another owner's profile or model (the evidence account owns both profiles).
- A console error, a Next.js error overlay, or a half-loaded skeleton.
- At 390: horizontal page scroll, truncated field labels, or a save control pushed off-screen.

## Acceptance

- All 11 files exist at the exact names above under
  `docs/evidence/settings-ai-models/r1b/`.
- Each desktop shot is 1440 × 900 (or the full page height at 1440 wide); each mobile shot is
  390 wide.
- The owner has seen the set; the report links this directory and states which checklist item each
  shot proves.
- If the rail/editor slice changes a screen materially, this plan is amended **before** the
  retake, not after.
