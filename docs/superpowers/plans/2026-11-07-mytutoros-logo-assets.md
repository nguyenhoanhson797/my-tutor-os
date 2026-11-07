# myTutorOS Logo Assets Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the DeepTutor logo artwork with myTutorOS (color, black, white, dark-mode) and regenerate the web app's brand files and favicons.

**Architecture:** A one-off Python/Pillow split turns the mockup into source PNGs in `application/assets/figs/logo/`. The existing `web/scripts/sync-logo-assets.mjs` (sharp) is extended to the new variants and a dedicated favicon source, then run to refresh `web/public/brand/*` and legacy aliases.

**Tech Stack:** Python 3 + Pillow 12 + numpy (one-off, not committed), Node 26 + sharp (existing script).

**Spec:** `docs/superpowers/specs/2026-11-07-mytutoros-logo-assets-design.md`

## Global Constraints
- Source image: `C:\Users\LENOVO\Desktop\myTutorOS EdTech Logo.png` (1774×887 RGBA); never modified.
- Variant names: `color`, `black`, `white`, `dark`; kinds: `logo` (symbol), `word`, `full`.
- Favicons 16/32 px from `favicon-symbol.png` (no sparkles); Apple touch icon 180 px from the full symbol on white.
- Legacy URLs `/logo.png`, `/logo_black.png`, `/banner.png`, `/logo-ver2.png` keep working.
- No "DeepTutor" text changes. No commit unless the user asks.

## Review Focus
- Split boundary: sparkles must land in the symbol, no "m" pixels in the symbol and no sparkle pixels in the wordmark — checked by viewing each output.
- Sparkle removal must remove only the orange stars, not the cap/book gradient — assert no pixel with hue in orange range remains, and visible-pixel count drops only by the sparkle area.
- Anti-aliased edges in solid variants keep their alpha (no jagged halos) — assert alpha channel equals source alpha.
- Dark variant recolors navy "myTutor" only, not the blue "OS" gradient — view on a dark background.
- 16 px favicon legibility — view enlarged.

---

### Task 1: Produce source artwork

**Files:**
- Create (scratch, outside repo): `D:\temp\mytutoros-logo\split.py`
- Replace: `application/assets/figs/logo/{color,black}-{logo,word,full}.png`
- Create: `application/assets/figs/logo/{white,dark}-{logo,word,full}.png`, `favicon-symbol.png`

**Interfaces:**
- Produces: 13 RGBA PNGs at source resolution, transparent background, consumed by Task 2 by file name.

- [ ] **Step 1:** Write `split.py`. Symbol mask = alpha>0 and (x < 530 or y < 340); word mask = alpha>0 and not symbol mask (cropping happens in sync). `full` = whole image. Black/white = RGB set to 0/255, alpha unchanged. Dark = pixels whose RGB is near navy (max channel < 90 and blue-dominant dark) recolored white. `favicon-symbol` = color symbol with orange pixels (R>200, G between 80 and 200, B<80, plus their anti-aliased fringe: hue 20–50°, saturation > 0.5) set transparent.
- [ ] **Step 2:** Run it; script asserts: alpha of every variant equals the source alpha within each mask; no orange-hue pixels remain in `favicon-symbol.png`; symbol bbox right edge < 560; word bbox left edge > 530.
- [ ] **Step 3:** View all 13 PNGs (dark and white ones composited on #0b1020) and confirm splits look right.

### Task 2: Extend the sync script, run it, update README

**Files:**
- Modify: `application/web/scripts/sync-logo-assets.mjs`
- Modify: `application/assets/figs/logo/README.md`
- Regenerated: `application/web/public/brand/*`, `application/web/public/{logo,logo_black,banner,logo-ver2,favicon-16x16,favicon-32x32,apple-touch-icon}.png`

**Interfaces:**
- Consumes: Task 1 file names.
- Produces: `/brand/{color,black,white,dark}-{logo,word,full}.png`, `/brand/favicon-{16x16,32x32}.png`, `/brand/apple-touch-icon.png`.

- [ ] **Step 1:** Change the variant loop to `["color", "black", "white", "dark"]`. Favicons: `artwork(favicon-symbol.png)` → `resize(size, size, { fit: "contain", transparent background })`. Apple icon: `artwork(color-logo.png)` resized to 148 contain, extended to 180×180 with white background, flattened.
- [ ] **Step 2:** Update README: myTutorOS name, the four variant sets, the favicon source.
- [ ] **Step 3:** Run `npm --prefix web run sync:logo` from `application/`. Expected: one size line per generated variant, exit 0.
- [ ] **Step 4:** Verify: legacy aliases byte-equal their `/brand/` sources; favicons are 16×16 / 32×32; apple icon is 180×180 with an opaque white corner pixel; view favicons enlarged 8× and the full/word images.
- [ ] **Step 5:** Regression: `npm --prefix web run test:node` (proxy-policy / upstream path tests) and `npx eslint scripts/sync-logo-assets.mjs` in `web/`. Expected: pass.

---

## Addendum: SVG, favicon.ico, installable app (Tasks 3–5)

Spec: Addendum section of `docs/superpowers/specs/2026-11-07-mytutoros-logo-assets-design.md`.

### Review Focus (addendum)
- Manifest fetched without cookies must not be redirected to /login — proxy-policy test.
- SVGs must render identically without any installed font — assert no `<text>`/`<font>`/`url(http`.
- Maskable icon content stays inside the 80% safe circle — asserted in verify script.
- `favicon.ico` must be a valid multi-size ICO — read back with Pillow, sizes {16,32,48}.
- Black/white SVG variants use exactly one fill color; dark variant keeps symbol gradients.

### Task 3: Wordmark font and SVG sources
**Files:** scratch `D:\temp\mytutoros-logo\{fonts,fontpick.py,build_svg.py,verify_svg.mjs}`;
create `application/assets/figs/logo/*.svg` (13); modify `application/assets/figs/logo/README.md`.
- [ ] Step 1: Write `verify_svg.mjs` (sharp from `web/node_modules`): for each of the 13 SVGs —
  parses and rasterizes at the PNG source size; no `<text`, `<font`, `url(http`; black/white
  variants have a single fill color; rasterized alpha IoU vs the matching PNG source ≥ 0.85
  (logo) / ≥ 0.80 (word, full). Run it: Expected FAIL (files missing).
- [ ] Step 2: `fontpick.py`: download OFL candidates from google/fonts (Outfit, Plus Jakarta Sans,
  Poppins, Sora, Manrope, Lexend, Urbanist, Figtree, Montserrat), instance bold/extra-bold weights,
  render "myTutorOS" scaled to the mockup word bbox, score IoU vs `color-word.png` alpha. Pick best.
- [ ] Step 3: Hand-author the symbol (cap, figure cut-out, tassel, book, sparkles, linear gradients
  sampled from the PNG). `build_svg.py` outlines the wordmark with fontTools (navy `myTutor`,
  gradient `OS`) and writes all 13 SVGs from one template (recolor for black/white/dark).
- [ ] Step 4: Run `verify_svg.mjs`: Expected PASS. View SVG vs PNG side by side for the user.

### Task 4: Sync script outputs
**Files:** modify `application/web/scripts/sync-logo-assets.mjs`; regenerated `web/public/brand/*`,
`web/public/favicon.ico`.
- [ ] Step 1: Extend `D:\temp\mytutoros-logo\verify.py` with checks: `public/favicon.ico` opens with
  sizes {16,32,48}; `brand/icon-192.png` 192², `icon-512.png` 512²; `icon-maskable-512.png` opaque,
  every non-white pixel within radius 204.8 of center; 13 SVGs in `brand/` byte-equal sources.
  Run: Expected FAIL.
- [ ] Step 2: Script: copy `*.svg`; ICO writer `writeIco(pngBuffers: Buffer[], file: string)`
  (6-byte header, 16-byte entries, embedded PNGs); icons via `artwork()` + `resize` contain;
  maskable: symbol contained in 280×280 on white 512 square.
- [ ] Step 3: `npm --prefix web run sync:logo`; run verify.py: Expected `ALL CHECKS PASS`.

### Task 5: Web wiring
**Files:** create `application/web/app/manifest.ts`; modify `application/web/app/layout.tsx:33-39`,
`application/web/lib/proxy-policy.ts:146-155`, `application/web/tests/proxy-policy.test.ts`.
- [ ] Step 1: Add to the "public files are exempt" test:
  `assert.equal(isAuthExempt("/manifest.webmanifest"), true);`
  `assert.equal(isProductOnlyAllowed("/manifest.webmanifest"), true);`
  Run `npm --prefix web run test:node`: Expected FAIL on those asserts.
- [ ] Step 2: Add `"/manifest.webmanifest"` to `PUBLIC_FILE_PATHS`; write `manifest()` returning
  `MetadataRoute.Manifest` per spec (colors from `THEMES[DEFAULT_THEME_ID].roles`); add icons to layout.
- [ ] Step 3: `npm run test:node`, `npm run typecheck`, `npx eslint` on changed files,
  `npm run architecture:check`, `npm run tokens:check` (in `web/`): Expected all pass.
