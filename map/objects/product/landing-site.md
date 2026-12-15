---
type: object
cluster: product
universe: live
status: verified
title: landing site
description: Static pre-release public site at mytutoros.com: landing/index.html, styles, copied brand/fonts and review evidence.
entity: landing/index.html
verified: 2026-12-15
commit: 082f7c78a35cabfe23d40d2889c2cab756c7deed
---

# Landing site

The static public site in `landing/` for https://mytutoros.com. Pre-release: it says "coming soon", offers no download, and is plain HTML/CSS with no build step, no JavaScript and no external requests; it works offline.

## Why this shape

Every external resource is forbidden by the page's CSP meta tag (`default-src 'none'; style-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'`, `landing/index.html:16`), so tokens, brand marks and font subsets are copied into `landing/` instead of fetched. Colours are copied from the web app's generated tokens to keep the same pop theme without a build; `evidence/` review screenshots are kept out of serving/deploy. Copy rules keep the pre-release page honest (no dates, prices, testimonials, counts, ratings, logos).

## Shape

- `landing/README.md:1-10` states pre-release, no build/JS/external resources; `:12-25` files table; `:27-39` tokens copied from `monolith/application/web/shared/design/generated/tokens.css`; `:41-53` copy rules; `:55-68` preview; `:80-87` serving instructions (copy contents except `evidence/`).
- `landing/index.html:16` CSP meta; `:2-11` owner notes/rules comment with the one public address `support@mytutoros.com`.
- Production serves it via Caddy bind mount `../../landing:/srv/landing:ro` (`monolith/deploy/compose.prod.yaml:41`) and `root * /srv/landing` (`monolith/deploy/Caddyfile:87-109`); `compose.market.yaml` also mounts it.
- Brand and font files are intentional copies from `monolith/application/web/public/brand` and `web/fonts` (with OFL licences under `landing/fonts/licenses/`).

Citations: `landing/README.md:1-10`, `landing/README.md:27-53`, `landing/index.html:2-16`, `monolith/deploy/compose.prod.yaml:41`, `monolith/deploy/Caddyfile:87-109`

## Connected to

- **owns:** public static pages and their local assets
- **owned-by:** repository root (product, frozen path)
- **joins:** `deploy-stack` (Caddy bind mount), `web-app` (source of copied tokens/brand/fonts)
- **looks-like-but-is-not:** `docs/landing/` (PR review screenshots, not the site); `docs/design/screenshots/` (older blue-theme screenshots, not used); web app's Next.js pages

## If you change this

- **Hits:** `deploy-stack` serving via Caddy mount; copy/CSP checklist in `landing/README.md`; if the app theme changes, copy the token values from web generated tokens and sync brand/font copies; `check-pr` treats `landing/` as static (skips backend/web), so verify manually; `landing/evidence/` must stay out of deploy.
- **Does not hit:** product build/tests, backend API, relay, desktop installer; `docs/landing/` unless you also update review evidence.

## Surfaces

| Surface | Role |
|---|---|
| public visitors | read static site at mytutoros.com |
| Caddy in production compose/market | serves `/srv/landing` read-only |
| reviewers | inspect `landing/evidence/` screenshots |

## See

- Source: `landing/index.html`
- Contract: `landing/CONTEXT.md`
- Rules: `landing/README.md`
