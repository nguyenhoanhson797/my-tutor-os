# Third-party notices

## Components whose licences need a notice

One row per component whose licence requires its notice to travel with it:
AGPL, LGPL, GPL, MPL, CC-BY, MIT, or the Microsoft redistributable terms, plus
the deployed images and this project. The in-app equivalent is the `/licenses`
page (`web/features/platform/legal/LicensesPage.tsx`).

| Component | Version | Licence | Upstream | Where it is used |
| --- | --- | --- | --- | --- |
| MyTutorOS application | this repository | Apache-2.0 | https://github.com/nguyenhoanhson797/my-tutor-os | The product. Licence text in `LICENSE`; the upstream notice is kept in `monolith/application/LICENSE`. |
| HKUDS/DeepTutor (upstream) | `v1.7.0` baseline | Apache-2.0 | https://github.com/HKUDS/DeepTutor | The work this product derives from. Copyright 2025 Data Intelligence Lab, The University of Hong Kong; kept unchanged in `monolith/application/LICENSE`. |
| PyMuPDF | 2.1 | AGPL-3.0 or Artifex commercial | https://github.com/pymupdf/PyMuPDF | PDF text and image extraction and page rendering: `reading/`, `services/parsing`, `services/rag`, `services/research`, `utils/`, `learning/`. In `requirements/lock.txt`; the resolved desktop lock does not contain it. |
| PyMuPDF Layout, PyMuPDF4LLM | 2.1 | No code of their own; both require `pymupdf==2.1` | https://github.com/pymupdf/PyMuPDF | Compatibility packages left in the lockfiles by the 1.x to 2.x upgrade; the 2.1 wheels contain only package metadata. |
| MinIO | `RELEASE.2025-04-22T22-12-26Z` | AGPL-3.0 | https://github.com/minio/minio | Object storage service, built unmodified from the pinned source (`monolith/deploy/minio/`). |
| psycopg, psycopg-binary | 3.3.3 | LGPL-3.0-only | https://github.com/psycopg/psycopg | PostgreSQL driver for the API, the worker and the desktop app. |
| python-telegram-bot | 22.8 | LGPL-3.0-only | https://github.com/python-telegram-bot/python-telegram-bot | Telegram partner integration (`requirements/modules/partners.txt`). |
| pyte | 0.8.2 | LGPL-3.0 | https://github.com/selectel/pyte | Terminal emulation that reads the Claude CLI `/model` screen (`services/subagent/claude_models.py`). |
| bidict | 0.24.1 | MPL-2.0 | https://github.com/jab/bidict | Transitive Python dependency; no direct import in application code. |
| certifi | 2026.11.20 | MPL-2.0 | https://github.com/certifi/python-certifi | Transitive; supplies the CA bundle for outbound TLS. |
| orjson | 3.13.0 | MPL-2.0 AND (Apache-2.0 OR MIT) | https://github.com/ijl/orjson | Transitive Python dependency; no direct import in application code. |
| tqdm | 4.70.1 | MPL-2.0 AND MIT | https://github.com/tqdm/tqdm | Transitive Python dependency; no direct import in application code. |
| BlockNote (`@blocknote/core`, `@blocknote/react`) | 0.56.0 | MPL-2.0 | https://github.com/TypeCellOS/BlockNote | Block editor behind the studio rich-text editor (`web/features/studio/editors/`). |
| sharp | 0.35.5 | Apache-2.0 | https://github.com/lovell/sharp | Image resizing for `next/image`. |
| libvips (`@img/sharp-libvips-*`) | 1.3.4 | LGPL-3.0-or-later | https://github.com/libvips/libvips | Native image library bundled inside the sharp binaries. |
| caniuse-lite | 1.0.30001810 | CC-BY-4.0 | https://github.com/browserslist/caniuse-lite | Browser support data, used at build time. |
| lightningcss | 1.33.0 | MPL-2.0 | https://github.com/parcel-bundler/lightningcss | Test tooling, through Vite; not part of the served bundle. |
| DOMPurify | 3.4.17 | MPL-2.0 OR Apache-2.0 | https://github.com/cure53/DOMPurify | Transitive through `mermaid`; no direct import in application code. |
| axe-core | 4.11.1 | MPL-2.0 | https://github.com/dequelabs/axe-core | Accessibility tests only. |
| PostgreSQL | 16.6-bookworm | PostgreSQL Licence | https://www.postgresql.org/about/licence/ | Database service. |
| Redis | 7.4.2-bookworm | RSALv2 / SSPLv1 | https://redis.io/legal/licenses/ | Rate limits and short-lived state. |
| Caddy | 2.10.2-alpine | Apache-2.0 | https://github.com/caddyserver/caddy | HTTPS reverse proxy. |
| ClamAV | 1.4-debian | GPL-2.0 | https://github.com/Cisco-Talos/clamav | Upload scanning; runs as its own service, unmodified. |
| Mailpit | 1.22.3 | MIT | https://github.com/axllent/mailpit | Desktop local mail sink (`runtime/mailpit/`). The upstream `LICENSE` ships beside `mailpit.exe`, staged from the pinned zip by `desktop/scripts/stage-notices.mjs`. |
| Microsoft Visual C++ 2015-2022 runtime (x64) | 14.51.36247.0 | Microsoft distributable-code terms (VC++ redistributable file list) | https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist | App-local beside the desktop PostgreSQL binaries (`runtime/postgres/bin/`: `msvcp140.dll`, `vcruntime140.dll`, `vcruntime140_1.dll`); notice `desktop/vendor/msvc-runtime/NOTICE.md`, shipped as `postgres/bin/NOTICE.md`. |

How the table was produced, on 2026-11-30:

- Python rows: every distribution in `monolith/application/requirements/lock.txt`
  (230 packages) and `desktop/requirements/windows-x64-desktop.lock.txt` (132
  packages) was looked up in its PyPI metadata, and the rows kept are the ones
  whose declared licence is AGPL, GPL, LGPL, MPL or CC-BY. `pymupdf-layout` and
  `pymupdf4llm` declare nothing, so their 2.1 wheels were opened and found to
  contain only `dist-info`.
- npm rows: read from the `license` field of each package in
  `monolith/application/web/package-lock.json`.
- Image rows: tags and digests from `monolith/deploy/compose.prod.yaml`,
  `compose.managed.yaml` and `monolith/deploy/IMAGES.md`.
- Everything else in those lockfiles is permissive (MIT, BSD, ISC, Apache-2.0,
  PSF) and carries its own licence file in the installed package.

Two points in this table are for counsel and the owner, not for this file to
decide:

- PyMuPDF is linked into the service and reached by users over the network,
  while MinIO runs as a separate program. Whether either makes the deployed
  service a "modified" AGPL program, and what the source-offer duty is, is a
  legal question; the options are recorded in
  [`docs/legal/source-offer-and-placeholders.md`](../../docs/legal/source-offer-and-placeholders.md).
- `monolith/application/LICENSE` is the upstream `LICENSE` kept as-is. It is
  not the canonical Apache-2.0 text: upstream had already changed a few words
  of the body and rewritten the appendix before this project existed, and its
  copyright line is theirs. It is kept unchanged because that notice belongs to
  upstream and must not be reworded. The unmodified Apache-2.0 text for this
  project is the root `LICENSE`.

## Google Fonts (self-hosted by `next/font`)

The web app self-hosts the following families through `next/font/google`. Each
family is licensed under the SIL Open Font License 1.1. The full license text
and copyright notice for every family is kept in
`application/web/fonts/licenses/<family>-OFL.txt`.

| Family | Theme use | License |
| --- | --- | --- |
| Inter | MyTutorOS display/body | SIL OFL 1.1 |
| Lora | reading/serif fallback | SIL OFL 1.1 |
| Lexend | Pop display | SIL OFL 1.1 |
| Nunito | Pop body/reading | SIL OFL 1.1 |
| Nunito Sans | Friendly body/reading | SIL OFL 1.1 |
| Bricolage Grotesque | Friendly display | SIL OFL 1.1 |

The files were downloaded from the Google Fonts repository (`google/fonts`,
`ofl/<family>/OFL.txt`) for the exact families loaded by
`application/web/app/layout.tsx`. The build subsets them to the Latin and
Vietnamese ranges and serves them as WOFF2.

## CSSwitch

- Project: [SuperJJ007/CSSwitch](https://github.com/SuperJJ007/CSSwitch)
- Source commit: `4e0af6ba7909dca22f1257b168172ecbe4af4836`
- License: MIT
- Copyright: Copyright (c) 2026 shanjunjie
- Adapted concepts: PKCE loopback login, auth generations, atomic credential updates, model-catalog cache invalidation, and redacted operation states.

MyTutorOS's Codex OAuth support draws on the design concepts listed above and
implements them independently against MyTutorOS's own settings directory, model
catalog, and provider lifecycle. The MIT license text from that source commit
follows:

```text
MIT License

Copyright (c) 2026 shanjunjie

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Hermes Agent

- Project: [NousResearch/hermes-agent](https://github.com/NousResearch/hermes-agent)
- Source commit: `7d6db4efb885856078e4d19f804035226df81e0d`
- License: MIT
- Copyright: Copyright (c) 2025 Nous Research
- Adapted concepts: Feishu/Lark device-code bot registration and the WeCom AI
  Bot QR creation flow, including their retry and terminal-error semantics.

MyTutorOS implements these protocols with its own async HTTP service, in-memory
session model, partner configuration merge, and Web administration interface.
The MIT license text from that source commit follows:

```text
MIT License

Copyright (c) 2025 Nous Research

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## thinking-orbs

- Project: [Jakubantalik/Libraries](https://github.com/Jakubantalik/Libraries) (`packages/thinking-orbs`)
- Source commit: `3862ffa345217443b63696a8c331a0664eea4b04`
- License: MIT
- Copyright: Copyright (c) 2026 Jakub Antalik
- Vendored files: `web/vendor/thinking-orbs/`

MyTutorOS vendors this package's source rather than depending on the published
`thinking-orbs` npm package, so the dotted thought-orbs can take the host row's
`currentColor` instead of a flat greyscale ramp. Those local changes are listed at the top of
`web/vendor/thinking-orbs/index.ts` and marked at each site. Everything else is
upstream's, unmodified. The MIT license text from that source commit follows:

```text
MIT License

Copyright (c) 2026 Jakub Antalik

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 7-Zip

- Project: [ip7z/7zip](https://github.com/ip7z/7zip)
- License: GNU LGPL 2.1 or later, with the unRAR restriction
- Use: `7za.exe` extracts the desktop runtime archive on first start. The binary is unmodified;
  `desktop/assets/7zip-COPYING.txt` and `desktop/assets/7zip-LICENSE.txt` carry the upstream
  licence and copying terms and are shipped beside it.
