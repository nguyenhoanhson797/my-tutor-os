# Chat UI parity — the ten go/no-go checks

Item 75, phase 1. Owner decisions (2026-11-26): **assistant-ui + `@assistant-ui/react-ag-ui`**, all three
surfaces in scope (builder, Guided lesson chat, Home), Home behind the same flag with the legacy chat kept until
parity sign-off, **per-user key** (BYOK, no shared or pooled spend), drafts only.

A surface does not ship until all ten checks pass **for that surface**. The harness runs the same script against
the legacy shell and the new shell and records both results; a check passes only when the new shell matches or
beats legacy on the stated criterion.

Owner of this list: tutor-ui. It is the go/no-go, so changing it needs the CTO.

---

## The ten checks

### 1. Home turn persists and restores

- **What**: send a message on Home, receive a streamed answer, reload, and the transcript is identical, turn for
  turn, with the same thread id.
- **Proof**: e2e script `parity/home-turn.spec` on `/` (or the Home route the flag enables); the script records
  the message list before the reload, reloads, and compares. Thread id asserted equal via the store API.
- **Pass**: same message count and text; no duplicate turn; no message taken from browser storage.

### 2. Lesson dock shares one session with the drawer

- **What**: a turn from the lesson dock and a turn from the drawer land in the same thread, with the same lesson
  anchor context, and the seeded/adapt turns still happen.
- **Proof**: e2e on a real lesson; assert the thread id from both mounts and the anchor context in the captured
  request body.
- **Pass**: one thread id, anchor present, seeded turn behaviour unchanged.

### 3. Guided face unchanged

- **What**: the Guided lesson transcript, lead switch, chips and orchestration states render and behave as they
  do today.
- **Proof**: the same scripted lesson run against legacy and new, screenshot diff at 1440 and 390, plus the
  orchestration state sequence from the app.
- **Pass**: no lost control, no changed state order, visual diff limited to the shell's chrome.

### 4. Builder chat turn and cards

- **What**: a builder turn streams, its tool cards render, and the builder's own actions still work.
- **Proof**: e2e in the builder route with the flag on; card presence asserted by role, not by class name.
- **Pass**: turn completes, every card the legacy shell renders is present and interactive.

### 5. Cards round-trip end to end

- **What**: proposal **approve** and **deny** both continue the run; navigate click calls the router without a
  full reload; remembered renders once; quiz answer round-trips.
- **Proof**: one scripted turn per card; capture the request body the browser posts to the AG-UI endpoint and
  assert the decision/answer is on the wire. Replaying the remembered event must not duplicate the card.
- **Pass**: all five behaviours; the captured wire body carries the decision and the answer; only standard
  AG-UI fields plus our own tool names.

### 6. Session auth on the endpoint

- **What**: the browser calls our AG-UI endpoint with the session cookie; an unauthenticated call is refused;
  no bearer token is minted for a Node proxy.
- **Proof**: request log from the e2e run (method, URL, headers present/absent), plus a logged-out case that
  must get the same 401/redirect the rest of the app gives.
- **Pass**: cookie present on the turn, no `Authorization` header, logged-out case refused, no Node proxy route
  in the product.

### 7. Per-user key, UI holds nothing

- **What**: the UI never sends key material; the turn uses the signed-in user's own key through the existing
  backend path; no shared-key or pooled-spend path exists.
- **Proof**: capture every request header and body from the e2e run and assert no key-shaped secret; the
  fail-closed case (user with no key configured) must return the backend's "not configured" answer, not a
  platform key.
- **Pass**: no key in any browser request; fail-closed proven; no setting on the screen can enable a shared key.

### 8. Thread and history from our store

- **What**: thread list and resume come from our store; the UI keeps no message state in `localStorage` or
  `IndexedDB`.
- **Proof**: storage dump after a turn is free of message content; the reload path hits the store; a second tab
  sees the same thread.
- **Pass**: no persisted transcript in the browser, same thread in a second tab.

### 9. Design system and dark mode

- **What**: tokens only, dark via `data-mode`, chat chrome adopts our type scale, radii, borders, focus ring and
  button styles; not a second design system.
- **Proof**: `eslint` design rule clean on the new files (no raw colour/radius/shadow literals); screenshots
  light and dark at 1440 and 390 for each surface.
- **Pass**: lint clean; dark is real dark (probe the computed background, not just the class).

### 10. Offline and bundle

- **What**: a blocked-network run shows no vendor call from the browser or the server; first-load gzip on each
  migrated route is at or below today's number.
- **Proof**: outbound recorder around the server process, Playwright route-abort for every non-loopback browser
  request, and the same-build gzip table against `scripts/route_budgets.mjs`.
- **Pass**: zero blocked hosts, zero vendor modules loaded, `net first-load delta <= 0` on each migrated route.

---

## How the harness records a run

One command per surface, one result file per run:

```
node scripts/chat-parity.mjs --surface home   --ui legacy --out .parity/home-legacy.json
node scripts/chat-parity.mjs --surface home   --ui next   --out .parity/home-next.json
```

Each result is `{surface, ui, checks: [{id, ok, detail, artefact}]}`; `--compare` diffs the two files and exits
non-zero unless every check passes. Artefacts (screenshots, request logs, storage dumps) go beside the result
under `.parity/`, which is gitignored; the summary JSON is what gets attached to the PR.

The harness must not need a model key to prove 1–10: a fixture AG-UI endpoint covers the card round-trips and
the auth/key cases are asserted from headers and the fail-closed response. A live key run is a separate,
manual check for the turn actually using the user's model (item 77 depends on it).

## What is deliberately not in the ten

- Visual identity of the new shell (covered by check 9's screenshots, not a separate gate).
- Suggestions, uploads, voice: they migrate after Home and get their own checklist when their PR opens.
- The A2UI catalog (PR 5) and quiz (#139, PR 6) have their own acceptance in those PRs.
