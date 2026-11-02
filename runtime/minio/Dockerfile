# Official MinIO release source, not a third-party replacement image.
FROM golang:1.24.2-bookworm AS build
ARG MINIO_COMMIT=0d7408fc9969caf07de6a8c3a84f9fbb10a6739e
RUN git init /source && cd /source && git remote add origin https://github.com/minio/minio.git && git fetch --depth 1 origin ${MINIO_COMMIT} && git checkout --detach FETCH_HEAD && test "$(git rev-parse HEAD)" = "${MINIO_COMMIT}"
WORKDIR /source
RUN go mod download && go mod verify
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /output/minio .

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/* && mkdir /data && chown 1000:1000 /data
COPY --from=build /output/minio /usr/local/bin/minio
COPY --from=build /source/LICENSE /usr/share/licenses/minio/LICENSE
USER 1000:1000
ENTRYPOINT ["minio"]
