---
primitive: item
preset: scope
title: Contracts and cutover
tags:
- scope
created: '2026-11-16T18:04:33Z'
updated: '2026-11-16T18:04:33Z'
picture_role: scope
status: proposed
priority: must
part_of:
- '[[ship-the-mytutoros-three-repo-portfolio]]'
---
Freeze the BE, Agent and FE contracts, pass a three-service E2E and restore drill, then route traffic through the hub compose and archive the monolith. The monolith keeps running until this gate passes.