# MyTutorOS landing page

The public home page for https://mytutoros.com. It is pre-release: it says the product is
coming soon and does not offer a download yet. It is a static site with no build step, no
framework, no external fonts, scripts, images or trackers. Everything is inline or in
`styles.css`, so it also works offline.

## Files

| File | What it is |
| --- | --- |
| `index.html` | Home page: notice strip, hero, four feature blocks, "Coming soon" strip, footer |
| `privacy.html` | Short placeholder privacy page (not lawyer-reviewed) |
| `terms.html` | Short placeholder terms page (not lawyer-reviewed) |
| `styles.css` | The only stylesheet. Colours come from the MyTutorOS "mytutor" theme; dark mode follows `prefers-color-scheme` |

The site does not use JavaScript. Icons and the favicon are inline SVG.

## Preview

Either open `landing/index.html` in a browser, or serve the folder on a spare port from the
repository root:

```powershell
python -m http.server 48080 --bind 127.0.0.1 --directory landing
# then open http://127.0.0.1:48080/
```

Use port 48080. Do not use 53000, 58000 or 55432 (developer stack) or the desktop app's
47010 to 47026.

## Where the GitHub URL lives

The project URL is written in one place only: the `href` of `<a id="github-link">` in
`index.html`. The other pages do not link to GitHub. Change that one attribute if the
repository moves.

The repository is **private** today, so the "View the project on GitHub" button returns 404 to
anyone who is not signed in with access. Do not change repository visibility from this page;
that is the owner's decision.

## Placeholders to replace before launch

- **Contact address.** Each page's footer or contact section says "to be confirmed before
  launch". Each place has a `TODO(owner)` HTML comment. There is no `mailto:` link until the
  address is confirmed. `contact@mytutoros.com` is not confirmed in the repository.
- **Privacy and terms text.** Both pages are short drafts. They need review by a lawyer
  before launch.

## Serving it later

The site will be hosted on the cloud VM together with the app. Copy the **contents** of
`landing/` into the web server's static root (for example `/var/www/mytutoros/`). Nothing
needs a build step or a server-side language.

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

Each page sets a Content-Security-Policy `<meta>` tag that allows only same-origin styles and
`data:` images, and no scripts or fonts. If you add a script or a font, update that policy on
every page.
