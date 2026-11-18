---
primitive: item
preset: component
title: FE web
status: running
tags:
- component
created: '2026-11-17T05:15:02Z'
updated: '2026-11-17T05:15:03Z'
store: ../mytutoros-web/context-rail
---
# FE web

## Store

- Child store: `../mytutoros-web/context-rail`
- Repository: `C:\Users\LENOVO\Desktop\mytutoros-web` (placeholder, commit `bd9bf05`)
- Source to extract: `my-tutor-os/application/web`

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

- The extraction has not started. The source still lives in `application/web` with the
  DeepTutor screens and the old cookie/CSRF proxy contract.
- The placeholder repository exists so the portfolio can register the component and its
  store before P6 begins.
