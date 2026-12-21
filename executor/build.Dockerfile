# canyon-build: the build image every app builds on under kpack (contracts/executor.md, Every app builds on
# Canyon's build image). Paketo's noble build image, pinned by digest, with libpq5, which PHP's pgsql and
# pdo_pgsql link and Composer loads to check a composer.json's ext-* (#1734), noble's own at build time
# (#1754); nothing else changes, and it ends as the stack's build user.
FROM docker.io/paketobuildpacks/ubuntu-noble-build@sha256:3d54047fa24f4eeac0666a8f58633424fb5e26752ede8ecab38023e06493b4e2
USER root
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends libpq5 && rm -rf /var/lib/apt/lists/*
USER 1001:1001
