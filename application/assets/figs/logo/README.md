# myTutorOS logo assets

The PNGs here are the approved source artwork, cut from the myTutorOS logo
mockup. Each set has three kinds: `logo` is the standalone symbol, `word` is the
wordmark, and `full` is the combined banner.

| Set     | Use                                                                 |
| ------- | ------------------------------------------------------------------- |
| `color` | Default, on light backgrounds                                       |
| `dark`  | On dark backgrounds: color symbol and "OS", white "myTutor"         |
| `black` | Single-color, on light backgrounds                                  |
| `white` | Single-color, on dark backgrounds                                   |

`favicon-symbol.png` is the symbol without the sparkles, used for the 16/32/48 px
favicons where the sparkles would blur.

Every PNG has a matching `.svg` drawn to the same coordinates, for sizes larger
than the PNG artwork (the symbol is about 440 px wide in the mockup). The SVG
outlines were traced from the PNG; the wordmark uses outlined Plus Jakarta Sans
ExtraBold (SIL Open Font License 1.1), so no font file is needed or shipped. The
SVG wordmark is a close match, not pixel-identical to the PNG. The SVGs have no
generator in the repository: edit them directly, or redraw from the PNGs.

The root README and translated READMEs use `color-full.png`.

After changing these sources, run:

```sh
npm --prefix web run sync:logo
```

This crops excess transparent padding without changing the artwork, creates
web-sized copies of every set in `web/public/brand`, regenerates the square
16/32 px favicons plus a 16/32/48 px `public/favicon.ico`, builds the 180 px
Apple touch icon on a white square (iOS fills transparency with black), and
writes the installable-app icons `icon-192.png`, `icon-512.png` and
`icon-maskable-512.png` used by `web/app/manifest.ts`. SVGs are copied as-is.
The application uses `/brand/*` URLs. Legacy
`/logo.png`, `/logo_black.png`, `/banner.png`, and `/logo-ver2.png` URLs also serve
the new artwork so existing saved documents keep working. Commit the generated
public files with any source changes; packaged builds use these public files.
