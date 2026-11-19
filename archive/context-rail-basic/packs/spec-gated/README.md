# spec-gated pack

A `basic`-compatible pack that requires four approved specifications before implementation:

1. ERD spec
2. User flow and low-wireframe spec
3. Endpoint spec
4. Folder structure spec

The pack adds six item presets: `sprint`, `feature`, `erd_spec`, `flow_spec`, `endpoint_spec` and `folder_spec`. Existing `task`, `bug`, `goal`, `scope` and other presets keep the `basic` workflow.

`operating.hierarchy` includes `goal -> sprint -> feature`, so each manager can run `rail next --into <feature>` and the CTO can run `rail next --into <sprint>`.

## Workflow

```text
feature:  intake -> spec_draft -> spec_review -> ready -> building -> feature_review -> done
spec:     spec_draft -> spec_review -> approved
```

`spec_review` and `feature_review` are not dispatchable. A spec can enter `approved` only through the `spec_done` gate, which requires a fresh human check. A feature can enter `done` only through the `feature_done` gate.

## Adoption (human-only)

The live store must declare the two custom gates before this pack can be selected. Run these as the human owner, not the CTO agent.

### 1. Add the gates to the charter

```powershell
$etag = (rail read show charter | ConvertFrom-Json).value.doc.etag
$gates = '{item_done: {require_checks: true, require_acceptance: false, require_review: true, require_human: false}, scope_done: {require_checks: true, require_acceptance: true, require_review: true, require_human: false}, merge: {require_checks: true, require_acceptance: false, require_review: true, require_human: false}, release: {require_checks: true, require_acceptance: true, require_review: true, require_human: true}, spec_done: {require_checks: true, require_acceptance: false, require_review: false, require_human: false}, feature_done: {require_checks: false, require_acceptance: false, require_review: false, require_human: false}}'
rail --actor human change update charter --expect $etag --set "gates=$gates" --confirm "APPROVE charter" --key cto-spec-gates
```

### 2. Approve the changed picture

```powershell
rail approve charter --confirm "APPROVE charter" --confirmer LENOVO
```

### 3. Validate and switch the pack

```powershell
rail ops pack validate --name spec-gated
rail --actor human ops pack use --name spec-gated --expect 609e7c8b62451a9b --dry-run
rail --actor human ops pack use --name spec-gated --expect 609e7c8b62451a9b --confirm "USE PACK spec-gated"
rail approve pack:spec-gated --confirm "APPROVE pack:spec-gated" --confirmer LENOVO
```

If `rail.yaml` changed since this file was written, use its current etag for `--expect`.

## Per-feature procedure

Create one sprint and the feature under it:

```powershell
rail change add sprint "<sprint>" --rel part_of=<goal> --tag phase-2
rail change add feature "<feature>" --rel part_of=<sprint> --tag phase-2
```

Create the four spec items:

```powershell
rail change add erd_spec "<feature> ERD" --rel part_of=<feature>
rail change add flow_spec "<feature> flow" --rel part_of=<feature>
rail change add endpoint_spec "<feature> endpoints" --rel part_of=<feature>
rail change add folder_spec "<feature> folders" --rel part_of=<feature>
rail change link <feature> depends_on <erd-spec>
rail change link <feature> depends_on <flow-spec>
rail change link <feature> depends_on <endpoint-spec>
rail change link <feature> depends_on <folder-spec>
```

The feature's own dependencies are advisory for status; the task dependencies below are the hard dispatch gate.

Declare one human check per spec. The check is not an acceptance check, so the CTO can declare it; only the human can pass it.

```powershell
rail check declare <feature>-erd-approved --target <erd-spec> --spec-file packs/spec-gated/templates/spec-check.json --expect absent
rail check declare <feature>-flow-approved --target <flow-spec> --spec-file packs/spec-gated/templates/spec-check.json --expect absent
rail check declare <feature>-endpoint-approved --target <endpoint-spec> --spec-file packs/spec-gated/templates/spec-check.json --expect absent
rail check declare <feature>-folder-approved --target <folder-spec> --spec-file packs/spec-gated/templates/spec-check.json --expect absent
```

The human approves each spec:

```powershell
rail --actor human check run <feature>-erd-approved --verdict pass --confirm "PASS <feature>-erd-approved"
rail --actor human check run <feature>-flow-approved --verdict pass --confirm "PASS <feature>-flow-approved"
rail --actor human check run <feature>-endpoint-approved --verdict pass --confirm "PASS <feature>-endpoint-approved"
rail --actor human check run <feature>-folder-approved --verdict pass --confirm "PASS <feature>-folder-approved"
```

The CTO moves each spec to `approved` after its check passes:

```powershell
rail change move <erd-spec> approved --expect <etag>
rail change move <flow-spec> approved --expect <etag>
rail change move <endpoint-spec> approved --expect <etag>
rail change move <folder-spec> approved --expect <etag>
```

Every implementation task must depend on all four specs:

```powershell
rail change add task "<task>" --rel part_of=<feature> `
  --rel depends_on=<erd-spec> --rel depends_on=<flow-spec> `
  --rel depends_on=<endpoint-spec> --rel depends_on=<folder-spec>
```

The dispatch guard refuses a task until all four spec items are in the `done` category.

## Limits

- The human check is not bound to the spec file bytes. If a spec is edited after approval, reopen it and reapprove it. A content-bound approval needs an engine change.
- `feature_done` is a manual closure gate. The engine shows the feature's children but does not refuse `done` while a child task is open; the CTO must not close a feature before its children are done or dropped.
- `rail next` in 3.3.1 does not filter `depends_on` blockers. Use `rail read status` to see blocked tasks; `rail loop dispatch` still refuses them.
- `rail next` treats only the literal actors `cto` and `human` as CTOs. A manager actor gets a worker card, so Feature Managers must use `rail read find --rel part_of=<feature>` plus `rail read status`; only the CTO uses the ranked `next --into` queue.
- A manual `rail change move <task> doing` can bypass the dependency. Dispatch is the hard gate; a human/CTO must not move blocked work by hand.

## Rollback

Before any `feature`, `erd_spec`, `flow_spec`, `endpoint_spec` or `folder_spec` item exists, switch back with the same `pack use` procedure and `--name basic`. Once those items exist, `basic` cannot serve their presets, so either keep this pack or explicitly drop/migrate those items first. `pack use` does not delete documents.
