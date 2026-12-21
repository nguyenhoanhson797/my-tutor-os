# MyTutorOS landing page

The public home page for https://mytutoros.com. It offers the Windows desktop preview (an
unsigned installer, published as a GitHub release in the public releases repository) and says
macOS and the hosted version are still coming, with no dates. It is a static site with no build
step, no framework, no JavaScript, no external fonts, scripts, images or trackers. Everything it
loads is in this folder, so it also works offline.

The page is built in the product's own **pop** theme (the app's default): 2px ink outlines,
hard offset shadows, the faint teal page grid, Lexend for headings and Nunito for body text.
It follows `prefers-color-scheme` for the app's pop dark palette.

## Files

| Path | What it is |
| --- | --- |
| `index.html` | Home page: header, hero with a product-style illustration, four-up strip, four product sections (authoring studio, guided lessons with the outline map, AI tutor, marketplace), how it works, download (Windows live, macOS upcoming, GitHub), FAQ, footer |
| `privacy.html`, `terms.html` | The owner-written privacy statement and terms, not lawyer-reviewed, accepted by the owner for the pilot on 2026-12-20 (18+). Header, footer and head are the landing's own; the body covers this site, the Windows desktop preview and the planned hosted version |
| `styles.css` | The only stylesheet: tokens, layout and every illustration. No inline `style=""` and no `<style>` blocks anywhere, because the CSP has no `'unsafe-inline'` |
| `brand/` | Brand files copied from `monolith/application/web/public/brand/`: `favicon-symbol.svg` (the mark, also the favicon), `dark-logo.svg` (the mark on dark), `color-word.svg` and `dark-word.svg` (wordmark), `favicon-32x32.png`, `apple-touch-icon.png` |
| `fonts/` | `lexend-latin.woff2` and `nunito-latin.woff2`: the variable latin subsets the app ships |
| `fonts/licenses/` | The SIL Open Font Licence texts for both families (`lexend-OFL.txt`, `nunito-OFL.txt`), copied from `monolith/application/web/fonts/licenses/` |
| `evidence/` | Screenshots of the page at 1440 and 390 in light and dark, used as review evidence in the pull request |

Light mode shows `favicon-symbol.svg` and `color-word.svg`; dark mode swaps to `dark-logo.svg` and
`dark-word.svg` with a `<picture>` `prefers-color-scheme` source, so no script is needed.

## Theme: where the colours come from

Every colour in `styles.css` is copied from the app's generated tokens,
`monolith/application/web/shared/design/generated/tokens.css`:

- the `:root, :root[data-theme="pop"]` block for light;
- the `:root[data-theme="pop"][data-mode="dark"]` block for dark (canvas `#16141a`, surface
  `#201d26`, text `#f5f3f7`, brand `#f5b3dc`).

Token names match the app's `--color-*` names, so a value can be searched for by name. Do not
invent a colour here. If a value is missing, add it to the app's theme first and copy it across.
The page grid is the app's own `--page-pattern`: two gradients of `teal-soft` at 21% on a 100px
cell.

## Rules for the copy

The copy must stay honest.

- No testimonials, customer counts, ratings, metrics or logos. No prices, plans or dates:
  `docs/product/enforced-limits.md` explains why pricing copy waits for the owner.
- The Windows download is real: it points at the stable alias asset
  `https://github.com/nguyenhoanhson797/my-tutor-os-releases/releases/latest/download/MyTutorOS-Setup.exe`,
  which always resolves to the newest installer and redirects straight to the file, so the
  button keeps working for every new release without editing this page. The releases page
  stays linked as "All releases" for older builds and the published SHA-256 checksums. The
  installer is unsigned; the copy says SmartScreen may warn.
- macOS has no build and must stay a disabled control with an "Upcoming" note, never a link.
  No macOS date is claimed. The hosted version is described as coming, with no date.
- Every illustration is HTML/CSS, is labelled "Illustration with an example course. Not a
  screenshot, not real data.", and shows no figure that could be read as a real metric.
- The platform marks in the download cards are the plain Simple Icons glyphs (CC0 1.0), pasted
  as SVG symbols in `index.html`; they are brand glyphs, not customer logos.
- The in-repo product screenshots under `docs/design/screenshots/` are in the older blue theme
  and show placeholder data, so they are not used here.
- The one public address is `support@mytutoros.com`. Search for `mytutoros.com` in all three
  pages if it ever changes.

## Preview

Either open `landing/index.html` in a browser, or serve the folder on a spare port from the
repository root:

```powershell
python -m http.server 48080 --bind 127.0.0.1 --directory landing
# then open http://127.0.0.1:48080/
```

Use a spare port in the 48xxx range. If 48080 is busy, pick the next free one. Do not use 53000,
58000 or 55432 (developer stack) or the desktop app's 47010 to 47026. Stop the server when you
are done.

## Placeholders to replace before launch

- **Support mailbox.** `support@mytutoros.com` is the owner's chosen address, but the mailbox is
  not live yet. It is a hard deploy precondition: `docs/operations/launch/OPEN_QUESTIONS.md`
  item 4.
- **Privacy and terms text.** Resolved for the pilot: the owner accepted this owner-written text
  (not lawyer-reviewed) on 2026-12-20, with 18+ as the age for the pilot. The pages state that
  and carry no effective date, matching the in-app policy, which also has no confirmed date.
  Do not add a placeholder banner or a legal-review claim; only counsel review, if the owner
  later buys it, replaces this statement.
- **Source and licence line.** `terms.html` links the public repository and names the application's
  licence (Apache-2.0) plus third-party licences. The repository has been public since
  2026-12-09, so the link works for any visitor.

## Serving it later

The site will be hosted on the cloud VM together with the app. Copy the **contents** of
`landing/` into the web server's static root (for example `/var/www/mytutoros/`), except
`evidence/`, which is only review material. Nothing needs a build step or a server-side language.
Serve `.woff2` as `font/woff2`.

Example nginx server block, commented out here as a reference only (it is not active config):

```nginx
# server {
#     listen 443 ssl;
#     server_name mytutoros.com;
#     root /var/www/mytutoros;
#     index index.html;
#
#     location / {
#         try_files $uri $uri/ =404;
#     }
# }
```

Each page sets this Content-Security-Policy `<meta>` tag:

```
default-src 'none'; style-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'
```

It allows only same-origin styles, same-origin fonts and `data:` or same-origin images, and no
scripts. If you add a script, an external resource or an inline style, update that policy on
every page, and think first about whether the page should need it.
