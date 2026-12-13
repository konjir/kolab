# syntax=docker/dockerfile:1
# Kolab's Docker image (docs/plans/konnect-pwa-self-hosting.md, part 5): Kolab's server, konnect's
# and Kolab's browser builds (apps/browser/konnect and apps/browser/kolab; not www) and the kolab
# CLI, as one non-root process on one port, its data all in Postgres. Every setting is a KONJIR_*
# environment variable (deploy/aws/README.md lists them). Migrations run as it starts, as
# `kolab serve` always runs them, and GET /healthz answers ok once the database does.
#
# Built from the repository's top, for linux/amd64 and linux/arm64:
#
#   docker buildx build -f deploy/image/Dockerfile --platform linux/amd64,linux/arm64 -t kolab .
#
# Everything is built on the builder's own platform: Kolab's code and its production dependencies
# are plain JavaScript (no native module), so the last stage only copies them onto each platform's
# Node, and a multi-platform build runs nothing under emulation.
#
# Node is production's (deploy/terraform/modules/kolab/main.tf's node_version); release.yml's image
# job passes it as NODE_VERSION.
ARG NODE_VERSION=22.23.3

# ---- build: the workspaces the image runs, compiled (tsc for the server and the CLI, Vite for the apps)
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /src
ENV NX_DAEMON=false NX_NO_CLOUD=true NX_TUI=false CI=true
COPY . .
# Only the image's workspaces (deploy/release/workspaces.mjs): the CLI and the server with what they
# depend on, and konnect's and Kolab's apps with their libraries. Never www, nor konnect's CLI.
RUN node deploy/release/workspaces.mjs @konjir/kolab @konjir/browser-konnect @konjir/browser-kolab > /tmp/workspaces \
 && npm ci --ignore-scripts --include-workspace-root $(sed 's/^/--workspace /' /tmp/workspaces) --no-audit --no-fund --loglevel=error \
 && node_modules/.bin/nx run-many -t build -p $(tr '\n' ' ' < /tmp/workspaces) --skip-nx-cache --output-style=static \
 && test -f apps/browser/konnect/dist/index.html && test -f apps/browser/kolab/dist/index.html && test -f apps/cli/dist/main.js
# What the image holds, gathered in /out: each workspace's package.json and dist/, which node
# resolves through node_modules' links, and the root's package files for the install below.
RUN mkdir -p /out/data \
 && cp package.json package-lock.json /out/ \
 && for d in apps/* apps/browser/* libs/* libs/browser/*; do \
      [ -f "$d/package.json" ] || continue; \
      mkdir -p "/out/$d" && cp "$d/package.json" "/out/$d/"; \
      if [ -d "$d/dist" ] && grep -qx "$(node -p "require('./$d/package.json').name")" /tmp/workspaces; then cp -r "$d/dist" "/out/$d/"; fi; \
    done \
 && rm -rf /out/apps/browser/www/dist \
 && cp /tmp/workspaces /out/.workspaces

# ---- deps: production dependencies alone. The browser apps' are all build-time
# (devDependencies), so their packages are only linked, for the server to find their dist/.
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-bookworm-slim AS deps
WORKDIR /app
COPY --from=build /out/ ./
RUN npm ci --omit=dev --ignore-scripts --include-workspace-root $(sed 's/^/--workspace /' .workspaces) --no-audit --no-fund --loglevel=error \
 && rm -rf .workspaces /root/.npm

# ---- the image
FROM node:${NODE_VERSION}-bookworm-slim
ARG VERSION=development
ARG REVISION=unknown
LABEL org.opencontainers.image.title="Kolab" \
      org.opencontainers.image.description="Kolab's server, with konnect and Kolab's web app, by Konjir" \
      org.opencontainers.image.source="https://github.com/konjir/kolab" \
      org.opencontainers.image.licenses="FSL-1.1-ALv2" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}"
# RDS's certificate bundle, for KONJIR_DATABASE_SSLMODE=verify-full (deploy/aws's stack).
# Fetched to a directory of its own and installed with its mode set apart: some builders (Apple's
# container) apply ADD's --chmod to the directories it creates too (the slim image has no /etc/ssl),
# which left /etc/ssl unreadable; install -D makes them 755.
ADD https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /tmp/rds/global-bundle.pem
RUN install -D -m 644 /tmp/rds/global-bundle.pem /etc/ssl/certs/rds-global-bundle.pem && rm -rf /tmp/rds
WORKDIR /app
COPY --from=deps /app/ ./
COPY --chmod=755 deploy/image/entrypoint.mjs deploy/image/entrypoint.mjs
COPY --chmod=755 deploy/image/kolab /usr/local/bin/kolab
# /data: a PGlite database when no Postgres is given (for trying Kolab, never for production).
COPY --from=build --chown=node:node /out/data /data
# Every address of the container, on one port. Nothing else is written to disk.
ENV NODE_ENV=production KONJIR_LISTEN_HOST=0.0.0.0 KONJIR_PORT=7420
USER node
EXPOSE 7420
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.KONJIR_PORT||7420)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENTRYPOINT ["node", "/app/deploy/image/entrypoint.mjs"]
CMD ["serve", "--quiet", "--data", "/data/kolab"]
