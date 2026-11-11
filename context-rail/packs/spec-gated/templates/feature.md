# {title}

## Problem

What user problem does this feature solve, and what happens if it is not built?

## Users and outcome

Who uses it, what do they do, and what observable outcome proves it works?

## Scope

In scope:

- ...

Out of scope:

- ...

## Required specs

All four are mandatory before implementation:

- ERD spec — data model, keys, indexes, retention, deletion.
- User flow and low-wireframe spec — actors, steps, states, accessibility.
- Endpoint spec — method, path, auth, request, response, errors, limits.
- Folder structure spec — backend, frontend, migrations, tests and ownership.

The feature is not ready for implementation until each spec is `approved` by the human.

## How to satisfy the gate

Create the four spec items as children of this feature, for example:

```text
rail change add erd_spec "<feature> ERD" --rel part_of=<feature>
rail change add flow_spec "<feature> flow" --rel part_of=<feature>
rail change add endpoint_spec "<feature> endpoints" --rel part_of=<feature>
rail change add folder_spec "<feature> folders" --rel part_of=<feature>
```

Declare one human check per spec, then ask the human to pass it:

```text
rail check declare <feature>-erd-approved --target <erd-spec> --spec-file packs/spec-gated/templates/spec-check.json --expect absent
rail check run <feature>-erd-approved --verdict pass --confirm "PASS <feature>-erd-approved"
rail change move <erd-spec> approved --expect <etag>
```

Repeat for the flow, endpoint and folder specs. The `spec_done` gate refuses `approved` without a fresh human verdict.

Every implementation task must depend on all four specs:

```text
rail change add task "<task>" --rel part_of=<feature> \
  --rel depends_on=<erd-spec> --rel depends_on=<flow-spec> \
  --rel depends_on=<endpoint-spec> --rel depends_on=<folder-spec>
```

The dispatch guard refuses a task until all four spec items are approved.

## Acceptance

- ...

## Risks and open questions

- ...
