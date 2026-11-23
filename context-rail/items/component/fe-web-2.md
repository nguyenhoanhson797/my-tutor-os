---
primitive: item
preset: component
title: FE web
status: running
tags:
- component
created: '2026-11-17T05:15:02Z'
updated: '2026-11-17T05:15:03Z'
store: mytutoros-web/context-rail
---
# FE web

## Store

- Child store: `mytutoros-web/context-rail`
- Repository: `C:\Users\LENOVO\Desktop\my-tutor-os\mytutoros-web`
- Branch in flight: `feat/fe-extraction` (`c7eb063`, scope correction `2ad4dec`)
- Source: `my-tutor-os/application/web` (history preserved with `git subtree split`)

## Contracts and Boundaries

- Owns the browser application: Next.js routes, design system, i18n, learner and creator
  surfaces, Agent UI and the limits admin view.
- Consumes the BE OpenAPI document and the Agent OpenAPI plus SSE schema. It holds no
  product truth and no server-side product database.
- Uses a bearer token from `sessionStorage`, RFC 9457 Problem Details and SSE; no cookie
  session and no CSRF header on product routes.
- Never imports the monolith's Python package or reads its version/settings files at build
  or runtime.

## Current State

- The web history is extracted into the nested child repository (920 tracked files).
- The DeepTutor strip, monolith build decoupling and the first `check:fast`/`build` run are
  the next step.
- The cookie/CSRF contract remains until `fe-contract-client` replaces it; that item owns
  the bearer/`sessionStorage`, Problem Details and SSE client work.
