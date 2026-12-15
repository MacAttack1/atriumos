# AtriumOS image. Build with `just build` (standard) or `just build-nvidia`.
ARG BASE_IMAGE=ghcr.io/ublue-os/kinoite-main:latest

# Build scripts live in a scratch stage and are mounted, not copied, into the image.
FROM scratch AS ctx
COPY build_files /

FROM ${BASE_IMAGE}
ARG VARIANT=standard
LABEL org.opencontainers.image.source=https://github.com/MacAttack1/atriumos \
      org.opencontainers.image.title=AtriumOS \
      org.opencontainers.image.licenses=GPL-3.0-only

COPY system_files/ /

RUN --mount=type=bind,from=ctx,source=/,target=/ctx \
    --mount=type=cache,dst=/var/cache \
    --mount=type=tmpfs,dst=/tmp \
    VARIANT="${VARIANT}" /ctx/build.sh

RUN bootc container lint
