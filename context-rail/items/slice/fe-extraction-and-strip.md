---
primitive: item
preset: slice
title: FE extraction and strip
status: planned
tags:
- slice
created: '2026-11-17T05:15:20Z'
updated: '2026-11-17T05:15:33Z'
part_of:
- '[[fe-web-2]]'
depends_on:
- '[[be-foundation-and-slice-1]]'
---
# FE extraction and strip

## Objective

Extract `application/web` into `mytutoros-web` with history and remove everything the
product does not serve, without changing the product's visual language.

## Acceptance

- The web history is extracted into the new repository; the monolith is tagged
  `monolith-final` before extraction.
- DeepTutor screens and routes the product never serves are removed, including settings/
  providers, the old knowledge screens, multi-user admin, runtime status, `/ws` chat and
  their dead API routes.
- The build no longer reads `../mytutoros/__version__.py`, `../data/user/settings`, the e2e
  fixture or the Dockerfile version copy; the version comes from a build argument.
- `npm run check:fast`, `npm run build` and the existing i18n/design checks pass in the new
  repository.
