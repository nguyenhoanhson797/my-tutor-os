# myTutorOS logo assets — design

Date: 2026-11-07

## Intent
Replace the DeepTutor logo artwork in the web app with the myTutorOS logo
(`C:\Users\LENOVO\Desktop\myTutorOS EdTech Logo.png`, 1774×887 RGBA, transparent
background, transparent figure and letter counters).

## Goals
- Six replacement sources in `application/assets/figs/logo/`: `color-{logo,word,full}.png`
  and `black-{logo,word,full}.png`.
- New variants: `white-{logo,word,full}.png` (solid white, dark backgrounds) and
  `dark-{logo,word,full}.png` (color symbol and "OS" gradient, white "myTutor").
- Favicons (16/32 px) use a simplified symbol: cap + figure + book, no sparkles.
- Generated public files refreshed through the existing `npm --prefix web run sync:logo`.

## Non-goals
- Renaming "DeepTutor" in UI copy, page titles, metadata or docs.
- New UI that shows the white/dark variants (they are served from `/brand/` and ready to use).
- Vector (SVG) redraw of the artwork.

## Approaches
- **Extend the existing sync pipeline (chosen).** Drop new sources into the source folder,
  extend `sync-logo-assets.mjs` to cover the `white`/`dark` sets and a dedicated favicon source.
  Keeps one documented path, keeps legacy URLs working.
- Separate one-off generator writing straight into `public/`: duplicates crop/favicon logic and
  the next `sync:logo` run would overwrite it.
- SVG trace: alters a gradient-heavy raster logo; out of proportion to the request.

## Design
1. One-off split (not committed): symbol = pixels left of x≈530 plus the orange sparkles above
   the wordmark; wordmark = remaining pixels; full = whole image. Favicon source = symbol with
   the orange sparkle pixels removed.
2. Solid variants recolor RGB from the alpha mask (black #000, white #fff). Dark variant recolors
   only the navy "myTutor" letters to white.
3. Sources added: the 12 PNGs above plus `favicon-symbol.png`.
4. `sync-logo-assets.mjs`: loop over `color`, `black`, `white`, `dark`; favicons 16/32 from
   `favicon-symbol.png` (padded square); Apple touch icon 180 px from the full symbol on a white
   square so iOS does not fill the transparency with black. Legacy aliases unchanged.
5. Update `assets/figs/logo/README.md` to describe myTutorOS and the new variants.

## Builder's calls
- Exact split coordinates and sparkle color threshold, verified by viewing the outputs.
- Apple touch icon white background and inner padding.

## Verification
- Run `sync:logo`; view every generated PNG, including favicons at actual size.
- `node --test` proxy-policy / product-upstream-calls tests (paths unchanged) and
  `npm run typecheck` if the script change touches TS (it does not expect to).
- No commit unless requested (shared tree, see `web/AGENTS.md`).

## Addendum (2026-11-07): SVG, favicon.ico, installable app

### Decisions (user)
- Hand-built SVG copy of the logo. Wordmark outlined from the closest open-source (OFL)
  geometric sans, chosen by measured overlap with the mockup wordmark; side-by-side shown
  before wiring in.
- Add `favicon.ico` and installable-app icons + web manifest.

### Approaches (wordmark)
- **Close open-source font, outlined (chosen):** scalable full logo; letters may differ slightly.
- Inter (already in app): no download, visibly further from the mockup.
- Symbol-only SVG: most faithful, but no scalable full logo.

### Design
1. SVG sources in `application/assets/figs/logo/`: `{color,black,white,dark}-{logo,word,full}.svg`
   and `favicon-symbol.svg`. Pure paths and gradients: no `<text>`, no fonts, no external refs.
   Symbol hand-drawn to match `color-logo.png`; README names the wordmark font and its OFL license.
2. `sync-logo-assets.mjs` also copies the SVGs to `web/public/brand/`, writes
   `web/public/favicon.ico` (16/32/48 px PNG entries from `favicon-symbol.png`), and
   `brand/icon-192.png`, `brand/icon-512.png` (transparent) and `brand/icon-maskable-512.png`
   (white square, symbol inside the central 80% safe zone).
3. `web/app/manifest.ts` (Next metadata route → `/manifest.webmanifest`): name/short_name
   "MyTutorOS", description from layout metadata, `start_url: "/"`, `display: "standalone"`,
   colors from the default theme tokens (`canvas` background, `brand` theme), the three icons.
4. `web/app/layout.tsx` icons: add `/favicon.ico` (`sizes: "any"`) and `/brand/favicon-symbol.svg`
   (`image/svg+xml`).
5. `web/lib/proxy-policy.ts`: add `/manifest.webmanifest` to `PUBLIC_FILE_PATHS`; browsers fetch
   manifests without cookies, so the auth gate and product-only switch would otherwise block it.
