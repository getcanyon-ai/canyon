# canyon-builder: the builder every app builds with on Docker (contracts/executor.md, Every app builds on
# Canyon's build image). Paketo's noble builder, pinned by digest, with libpq5, which PHP's pgsql and
# pdo_pgsql link and Composer loads to check a composer.json's ext-* (#1734), noble's own at build time
# (#1754); nothing else changes, and it ends as the stack's build user.
FROM docker.io/paketobuildpacks/ubuntu-noble-builder@sha256:fc2f8dcfbd426754a7916e4b70672dc56c96c22d2d39348cd62f9f083846a06f
USER root
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends libpq5 && rm -rf /var/lib/apt/lists/*
USER 1001:1001
