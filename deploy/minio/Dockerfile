# Official MinIO release source, built unmodified. Same pinned commit and
# build approach as runtime/minio/Dockerfile (local development). Base images
# are pinned by manifest digest; record changes in deploy/IMAGES.md.
#
# AGPL-3.0: legal sign-off is a go-live blocker (see the cloud MVP plan).
FROM golang:1.24.2-bookworm@sha256:79390b5e5af9ee6e7b1173ee3eac7fadf6751a545297672916b59bfa0ecf6f71 AS build
ARG MINIO_COMMIT=0d7408fc9969caf07de6a8c3a84f9fbb10a6739e
RUN git init /source && cd /source && git remote add origin https://github.com/minio/minio.git && git fetch --depth 1 origin ${MINIO_COMMIT} && git checkout --detach FETCH_HEAD && test "$(git rev-parse HEAD)" = "${MINIO_COMMIT}"
WORKDIR /source
RUN go mod download && go mod verify
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /output/minio .

FROM debian:bookworm-slim@sha256:99c0b25c46d0214d5a2091092e7908907dcaecd6a962cde0ac700acee222b6f3
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/* && mkdir /data && chown 1000:1000 /data
COPY --from=build /output/minio /usr/local/bin/minio
COPY --from=build /source/LICENSE /usr/share/licenses/minio/LICENSE
USER 1000:1000
ENTRYPOINT ["minio"]
