# Image digests

Base images are pinned by manifest digest in the Dockerfiles and in `compose.prod.yaml`.
Built image IDs are the local content IDs from the rehearsal build on 2026-10-31.
Rebuild on the server with `monolith/deploy/scripts/deploy.sh <tag>` and record the new IDs here.

> **2026-12-03: the cloud is API-only.** The `web` service is no longer part of
> `compose.prod.yaml`, `deploy.sh` or the Caddy routes; `/` is a short API
> notice and page paths return 404. `Dockerfile.web` stays in the repo because
> the desktop embeds that build, and the web image rows below are history.

## Pinned base images

| Image | Tag | Manifest digest | Used by |
| --- | --- | --- | --- |
| `python` | `3.13-slim-bookworm` | `sha256:281d39ff02e3b389401586134ff9e6572954687822a58055ec07a60ded4e0b7f` | `Dockerfile.api` (API and worker) |
| `node` | `22.23.4-bookworm-slim` | `sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da` | `Dockerfile.web` (build and runtime) |
| `caddy` | `2.10.2-alpine` | `sha256:4c6e91c6ed0e2fa03efd5b44747b625fec79bc9cd06ac5235a779726618e530d` | `caddy` service |
| `postgres` | `16.6-bookworm` | `sha256:557fea37a744d5f4c8faab304b0a90858b53ab119735a88c131fd19dab802f36` | `postgres` service |
| `redis` | `7.4.2-bookworm` | `sha256:fbdbaea47b9ae4ecc2082ecdb4e1cea81e32176ffb1dcf643d422ad07427e5d9` | `redis` service |
| `golang` | `1.24.2-bookworm` | `sha256:79390b5e5af9ee6e7b1173ee3eac7fadf6751a545297672916b59bfa0ecf6f71` | `minio/Dockerfile` build stage |
| `debian` | `bookworm-slim` | `sha256:99c0b25c46d0214d5a2091092e7908907dcaecd6a962cde0ac700acee222b6f3` | `minio/Dockerfile` runtime stage |
| `clamav/clamav` | `1.4-debian` | `sha256:cac3829563613e6eb21962bc2e6ef999492d4c20c01f17d0b5bec2f4b7ce0320` | `clamav` service. Multi-arch (amd64, arm64, ppc64le). Replaced `1.4.3` on 2026-11-23: that tag is amd64-only, so it cannot run on an ARM host (Oracle Ampere A1 free tier). |

## Built images (local rehearsal, 2026-10-31)

The current rehearsal (`rehearsal-8`, deployed with `deploy.sh`, without volume changes) runs the images listed first. The `rehearsal-7` IDs are kept for reference, followed by `rehearsal-6`, `rehearsal-5`, the `rehearsal-4` clean-run and `rehearsal-3` IDs.

| Image (tag) | Built from | Image ID | Notes |
| --- | --- | --- | --- |
| `my-tutor-os-prod/web:rehearsal-8` | `monolith/deploy/Dockerfile.web` (Compose build) | `sha256:8a96b1f24dadb511bf52d7dffdc879c5019653db8e6e2769225886b08cc04dda` | Running as `my-tutor-os-prod-web-1`. Includes the web fixes for signed-out verify and invite pages and the verify success state. |
| `my-tutor-os-prod/app:rehearsal-8` | `monolith/deploy/Dockerfile.api` (Compose build) | `sha256:551b198c75407afd9f95c59ab981c0c670acdf08fe9ac2aa5e0d4c9b52756083` | Running as the api and worker. Includes the login failure lock (`mytutoros/platform/ratelimit.py`, `identity/router.py`). |
| `my-tutor-os-prod/web:rehearsal-7` | `monolith/deploy/Dockerfile.web` (Compose build) | `sha256:3cd3a6258c84a0f19c938c95f99eb9128467b13ba2853565bbc2932784fd0a43` | Previous rehearsal. |
| `my-tutor-os-prod/app:rehearsal-7` | `monolith/deploy/Dockerfile.api` (Compose build) | `sha256:3c3e8832c6e2733a92892eb9aab6809fe2fd6f98fe4cd914c1079ac316b84c8b` | Previous rehearsal. |
| `my-tutor-os-prod/web:rehearsal-7` | `monolith/deploy/Dockerfile.web` (Compose build) | `sha256:3cd3a6258c84a0f19c938c95f99eb9128467b13ba2853565bbc2932784fd0a43` | Running as `my-tutor-os-prod-web-1`. Same source as rehearsal-6 for the web app. Caddy now sends `frame-ancestors 'none'` and `X-Frame-Options: DENY`. |
| `my-tutor-os-prod/app:rehearsal-7` | `monolith/deploy/Dockerfile.api` (Compose build) | `sha256:3c3e8832c6e2733a92892eb9aab6809fe2fd6f98fe4cd914c1079ac316b84c8b` | Running as the api and worker. Rehearsal overlay adds the Mailpit CA bundle (`SSL_CERT_FILE`). |

| Image (tag) | Built from | Image ID | Notes |
| --- | --- | --- | --- |
| `my-tutor-os-prod/web:rehearsal-6` | `monolith/deploy/Dockerfile.web` (Compose build) | `sha256:90949e961cf960fbe45c2878639585471c754628599f0fa25c28224efd32194e` | Running as `my-tutor-os-prod-web-1`. Built with `MYTUTOROS_PRODUCT_ONLY=true`. Includes `theme.css` rule `:where(.mt-product) a`. |
| `my-tutor-os-prod/app:rehearsal-6` | `monolith/deploy/Dockerfile.api` (Compose build) | `sha256:33fd5b9be6ac2b7cc56ca88f95416b86569a531faf74ebe74e2ed2461428c42f` | Running as the api and worker. Includes the trusted-proxy change (`PLATFORM_TRUSTED_PROXY=172.28.10.2`). |
| `my-tutor-os-prod/app:local` (docker build, 2026-10-31, trusted-proxy change) | `monolith/deploy/Dockerfile.api` (`docker build`) | `sha256:c264da24d16a72d878b0c723e7819c7eb4936edb94676e995079d1a98a3e7b46` | Not the image that is running. Its `clientip.py` matches the source. |
| `my-tutor-os-prod/web:rehearsal-5` | `monolith/deploy/Dockerfile.web` (Compose build, created 15:27) | `sha256:e5716a0b97940543c9027617953b61daef2527381f3efbc53d8d20f63c5fc6f6` | Previous rehearsal. Built with `MYTUTOROS_PRODUCT_ONLY=true`. `/explore` JavaScript contains "Create and share your own courses". |
| `my-tutor-os-prod/app:rehearsal-5` | `monolith/deploy/Dockerfile.api` (Compose build) | `sha256:e35b54603f0d5548487ac3a1e05b64d18c7d49cb3f5d0b7de40d22746b75aa09` | Previous rehearsal. `platform/identity/router.py` matches the source at that time. |
| `my-tutor-os-prod/web:local` (docker build, rebuilt 2026-10-31) | `monolith/deploy/Dockerfile.web` (`docker build`) | `sha256:dffcc9b8fabb3842f59a035d5ff34d45c9bdebc81c8a50b63ead48fc01d4bed9` | Not the image that is running. Kept for reference. |
| `my-tutor-os-prod/app:local` (docker build, rebuilt 2026-10-31) | `monolith/deploy/Dockerfile.api` (`docker build`) | `sha256:50c7450afa396743f050f89ad2ff048b7e310d19c43ebb4da9cf19c00327c263` | Not the image that is running. Kept for reference. |

The `rehearsal-4` clean-run IDs and the earlier `rehearsal-3` IDs are listed below. The plain `docker build` IDs are listed too. The build paths produce different IDs from the same source, and IDs change between Compose deploys even when layers are cached. Record the ID of the image you deploy.

| Image (tag) | Built from | Image ID | Notes |
| --- | --- | --- | --- |
| `my-tutor-os-prod/app:rehearsal-4` | `monolith/deploy/Dockerfile.api` (Compose build) | `sha256:861f6d80fe9cf7477776f62c28471b515c1e6d0cdb383a2c7b30a884eebd24c6` | Running in the clean rehearsal (api and worker). Uvicorn target `mytutoros.app.platform_agent:create_app`. Worker runs `python -m mytutoros.app.platform_agent`. |
| `my-tutor-os-prod/web:rehearsal-4` | `monolith/deploy/Dockerfile.web` (Compose build) | `sha256:de661702e1328aad0dfda6a0851fae6fb36bac0c46c46975c4063b346ae5e982` | Running in the clean rehearsal. Built with `MYTUTOROS_PRODUCT_ONLY=true` and `NEXT_PUBLIC_API_BASE=https://localhost`. |
| `my-tutor-os-prod/minio:RELEASE.2025-04-22T22-12-26Z` (rehearsal-4) | `monolith/deploy/minio/Dockerfile` | `sha256:6c243a310d603813b1cd7b98eaa75ee6bc0521323b25b51506a376f71226f8da` | Running in the clean rehearsal. |
| `my-tutor-os-prod/app:rehearsal-3` | `monolith/deploy/Dockerfile.api` (Compose build) | `sha256:33b4b9b0e2cac0eef81d2fb570da8a8c943996da1e3c108c52192a558846c4f9` | Earlier rehearsal, kept for reference. Uvicorn target `mytutoros.app.platform_agent:create_app`. Worker runs `python -m mytutoros.app.platform_agent`. |
| `my-tutor-os-prod/app:local` | `monolith/deploy/Dockerfile.api` (`docker build`) | `sha256:e5776ecbaea741000c01cbc2c891a92939043c140f125c083390f593e2db54f0` | Same source. Used by the backup and restore scripts through `APP_TAG=local`. |
| `my-tutor-os-prod/web:rehearsal-3` | `monolith/deploy/Dockerfile.web` (Compose build) | `sha256:1b2ae9a10ecf249b5f90e9cfef0c7fe8048295fd02e7f247b375ee53c1e6a22a` | Running in the rehearsal. Built with `MYTUTOROS_PRODUCT_ONLY=true` and `NEXT_PUBLIC_API_BASE=https://localhost`. Next build passes the type check (63 of 63 pages). |
| `my-tutor-os-prod/web:local` | `monolith/deploy/Dockerfile.web` (`docker build`) | `sha256:aab33a5505537d00bc4d93eeec3d2dc78f747b4c43b05e59fb6629f23c6d75d8` | Same build arguments as above, built from the source at the rehearsal-3 deploy. |
| `my-tutor-os-prod/minio:RELEASE.2025-04-22T22-12-26Z` | `monolith/deploy/minio/Dockerfile` | `sha256:cb7c626780f258aa679e57660470fcb58f5f00fc1be12526fc11a98160270bbc` (running) | MinIO commit `0d7408fc9969caf07de6a8c3a84f9fbb10a6739e`, built from official source. Earlier builds recorded `sha256:1d3016c5…` and `sha256:7287ef07…`. AGPL review is a go-live blocker. |

The application code in these images is the working tree at build time. Tag and rebuild from the release tag before production.
