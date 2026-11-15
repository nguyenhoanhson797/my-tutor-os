---
primitive: note
preset: note
title: CTO continuation 2026-11-15 Rail maintenance and split
tags: []
created: '2026-11-15T01:06:19Z'
updated: '2026-11-15T01:06:19Z'
about:
- '[[ship-the-mytutoros-course-native-learning-mvp]]'
---
# CTO continuation: Rail maintenance and three-repo implementation

## Verified state

The owner authorized the runtime-neutral store upgrade. The upgrade completed through `rail --actor human ops upgrade --confirm "UPGRADE store"`; record `01M7EBBDCYX5B0HZMRS23D58JQ` preserves its changes. Customized profiles were preserved except for removed runtime keys.

The owner then explicitly selected confirmer `LENOVO`, `APPROVE charter`, and `APPROVE pack:basic` in chat. Those exact human decisions were recorded with the fresh snapshot digest `e894319c4b01cd8e73d5e846a3bcb20e04e647ac6dfee29d34b94b1fa00632e4`. Pack approval: `01M7EBG1VW448MHGMZP1ZKQTQ2`. Charter approval: `01M7EBG6H7QXSHSBM1TV5CXA5F`.

The CTO profile's reference to the retired CTO review-checklist copy was removed through an etag-checked gateway update, record `01M7EBHGQ52S6DKKW36Q4JQPJ9`. No permission, budget, acceptance Check, charter, selected pack, or release gate was widened or weakened.

`rail gate`: exit 0, zero errors, three warnings. `rail --actor cto next`: exit 0. `rail read status`: exit 0, charter approved, protected hashes unchanged. The remaining doctor warnings are a cached 30-second code-graph timeout and two untriaged legacy dispatch reports. Legacy dispatch reports record two failed Droid attempts each, not successful candidates.

## Unresolved adapter export

`rail --actor cto ops adapters render` refused with `CONFLICT`: the upgrade seeded `workspace/profiles/implementer/skills/lean-testing.md`, while the customized policy remains at `workspace/skills/lean-testing.md`. Both have name and slug `lean-testing`, but their text differs. The project policy explicitly has no mandatory test-first policy; the seeded guidance requires it. The project's policy remains authoritative.

The public update and rename handlers require a unique slug; neither exposes a scoped mutation selector. The renderer refuses differing copies. Therefore the duplicate cannot safely be repaired through the current public gateway commands. No store file, SQLite index, adapter, or installed Context Rail source was edited by hand. Adapter rendering remains blocked pending a supported repair or explicit authorization for an upstream fix. This limitation does not block the verified runtime reads or the independent BE/Agent implementation.

## Implementation tracking

The owner-approved three-repo design and contracts supersede work on the archived monolith runtime. Preserve the two legacy closeout Items and their evidence; pause them as blocked rather than falsely marking them done. Unblock requires an archived-monolith candidate and separated review, or an explicit archival disposition.

BE Plan 1 candidate is `351bc61` on `feat/be-foundation`, not pushed or merged. Agent Tasks 1 and 2 have separated SDD approvals at `27eff43` and `81bc602`; they are not a Phase P4 exit or a Rail completion. Resume Agent Task 3 on `feat/agent-foundation`. Resolve BE Plan 2's recorded migration-safety, feedback, assets, interface, route-set, commit-scope, and lean-testing inconsistencies before execution.

Track new BE and Agent work under distinct Items and external-repo SDD ledgers. Never use the monolith Checks or unrelated hub commits as proof for external-repo candidates. Keep at most two active implementation Items. No publish, push, merge, tag, deployment, secret rotation, or external platform write is authorized by this maintenance record.
