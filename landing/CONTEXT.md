# landing — static public site contract

**Job:** Static public site at `landing/` served at mytutoros.com:
`index.html`, `privacy.html`, `terms.html`, `styles.css`, copied brand/font assets and
`evidence/` review screenshots. It offers the Windows desktop preview (a direct
GitHub release download), shows macOS as upcoming (disabled) and links the public
repository; macOS and the hosted version have no dates.

## Inputs

- `landing/README.md`
- `landing/index.html`
- `landing/styles.css`
- `landing/privacy.html`
- `landing/terms.html`
- `monolith/application/web/shared/design/generated/tokens.css`
- `monolith/deploy/compose.prod.yaml`

## Rules

- No build step, no framework, no JavaScript, no external fonts/scripts/images/trackers;
  everything loads locally so the site works offline. No inline `style=""` or `<style>` blocks;
  each page sets the restrictive CSP meta tag (`index.html:16`) — update it only with the owner.
- Copy stays honest: pre-release software, the Windows preview download is live, macOS and the
  hosted version are "upcoming" with no dates, no testimonials/counts/ratings/prices/customer
  logos (the platform marks in the download cards are brand glyphs); illustrations are HTML/CSS
  and labelled. The one public address is `support@mytutoros.com`.
- Colours/token names are copied from `monolith/application/web/shared/design/generated/tokens.css`;
  brand/fonts are intentional copies of the web app's public assets. Change the app theme first,
  then copy; keep `brand/` and `fonts/` licences in `fonts/licenses/`.
- `evidence/` is review material only and is excluded when serving/deploying. `landing/README.md`
  is the detailed rules/preview/serving reference.
- Production serving is the Caddy bind mount `../../landing:/srv/landing:ro`
  (`monolith/deploy/compose.prod.yaml:41`); changing this folder affects deploy-stack.

## Check

Manual preview from the repository root:
`python -m http.server 48080 --bind 127.0.0.1 --directory landing` (use a spare 48xxx port,
never developer-stack ports), then check the CSP/copy checklist in `landing/README.md`.
`check-pr` classifies `landing/` as static (no backend/web build passes run); there is no
automated landing test today — treat that as a check gap and inspect both light/dark pages.
