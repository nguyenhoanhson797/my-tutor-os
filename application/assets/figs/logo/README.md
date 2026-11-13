# myTutorOS logo assets

The mark is an **agent reading a book**: a pale robot head with a dark visor and
two "happy" eyes, an antenna, ear muffs, and an open two-tone book held by two
fists. The head is tilted slightly to the right and the eyes are asymmetric —
exactly as in the approved artwork.

## Geometry is traced, not redrawn

`source/friendly-robot.png` is the authoritative artwork. `trace-logo.mjs`
classifies its pixels against sampled reference colours, splits each colour
into connected components, assigns a semantic role to each part (head, visor,
eyes, antenna, muffs, chin, pages, fists), and traces every part with potrace
into `traced.json` — one vector path per part, in draw order, in source-pixel
coordinates. `build-logo.mjs` only fits those paths into the symbol box and
paints them, so the logo's paths are the artwork's paths: the tilt, the eye
curves, the page sweep and the fist shapes cannot drift from the source.

Re-trace only if the source artwork changes:

```sh
npm install --no-save potrace          # from application/; not a project dependency
node assets/figs/logo/trace-logo.mjs   # rewrites traced.json
```

(`TRACE_TOOLS=<dir>` can point at an existing install instead.)

Each set has three kinds: `logo` is the standalone symbol, `word` is the
wordmark, and `full` is the combined banner.

| Set     | Use                                                                     |
| ------- | ----------------------------------------------------------------------- |
| `color` | Default, on light backgrounds                                           |
| `dark`  | On dark backgrounds: the frame flips light so the muffs and fists read   |
| `black` | Single colour, on light backgrounds: silhouette with cut detail          |
| `white` | Single colour, on dark backgrounds: silhouette with cut detail           |

The colour and dark sets are the same drawing with different inks. The
monochrome sets keep the silhouette and cut the detail out of it with a mask —
the eyes become holes, and rings around the head, visor, chin and fists plus
the spine line separate the merged shapes — so they read on the surface they
are meant for instead of collapsing into a blob.

## Generated, not hand-edited

Every `.svg` and `.png` here is produced by `build-logo.mjs` from `traced.json`.
Edit the generator or re-trace, not the output:

```sh
node assets/figs/logo/build-logo.mjs   # from application/
npm --prefix web run sync:logo         # from application/
```

`build-logo.mjs` rasterizes the SVG artwork with `sharp`, so the PNG and vector
can never drift apart. The traced paths are fitted into the 444x380 symbol box
and the 1130x215 wordmark box that `web/shared/ui/BrandLogo.tsx` reserves, so the
mark's intrinsic sizes stay stable and nothing shifts when the artwork changes.

## Palette

The mark ships in **Pop** (`web/shared/design/themes/pop.theme.json`) by default
so the logo and the product interface share one colour language.
`LOGO_PALETTE=mockup` builds the artwork's own green instead; `LOGO_OUT=<dir>`
writes a preview build elsewhere without touching these assets.

| Role          | Light                  | Dark                   | Used for                     |
| ------------- | ---------------------- | ---------------------- | ---------------------------- |
| ink           | `#060606` ink          | `#c9c4d0` textMuted    | muffs, fists, antenna stem   |
| visor         | `#060606` ink          | `#201d26` surface      | visor and chin               |
| head          | `#eeeffa` surfaceMuted | `#f5f3f7` text         | head                         |
| brand         | `#feb4f7` brand        | `#f5b3dc` dark brand   | antenna ball, eyes, left page |
| violet        | `#8248cc` violet       | `#cdb8ff` dark violet  | right page                   |

If Pop's palette moves, update the constants at the top of the generator and
rebuild. The values are copied rather than imported because the artwork ships as
static SVG in READMEs, emails and favicons where no theme is loaded.

The wordmark reuses the approved Plus Jakarta Sans ExtraBold outlines (SIL Open
Font License 1.1), with the "OS" gradient recoloured to Pop's pink-to-violet.

`favicon-symbol` is the same traced drawing fitted to a 200x200 icon box — no
tile and no redraw, so the icon cannot drift from the mark.

`application/README.md` and the translated READMEs use `color-full.png`.

## What `sync:logo` does

This crops excess transparent padding without changing the artwork, creates
web-sized copies of every set in `web/public/brand`, regenerates the square
16/32/48 px favicons plus a 16/32/48 px `public/favicon.ico`, builds the 180 px
Apple touch icon on a white square (iOS fills transparency with black), and
writes the installable-app icons `icon-192.png`, `icon-512.png` and
`icon-maskable-512.png` used by `web/app/manifest.ts`. SVGs are copied as-is.
The application uses `/brand/*` URLs. Legacy `/logo.png`, `/logo_black.png`,
`/banner.png`, and `/logo-ver2.png` URLs also serve the new artwork so existing
saved documents keep working. Commit the generated public files with any source
changes; packaged builds use these public files.