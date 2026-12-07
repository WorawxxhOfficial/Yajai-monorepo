# syntax=docker/dockerfile:1
# YaJai web app served by Caddy, which also proxies the API (BRD 12.2). Build from the repo root:
#   docker build -f apps/web-app/Dockerfile .
# Normal build: the real API, no demo data (scripts/check-bundle.mjs fails the build otherwise).

FROM node:22.23.5-bookworm-slim AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && corepack prepare pnpm@11.24.0 --activate
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web-app/package.json apps/web-app/
COPY apps/web-prototype/package.json apps/web-prototype/
COPY packages/contract/package.json packages/contract/
COPY packages/domain/package.json packages/domain/
COPY services/api/package.json services/api/
RUN pnpm install --frozen-lockfile --filter @yajai/web-app...
COPY packages/contract packages/contract
COPY packages/domain packages/domain
COPY apps/web-app apps/web-app
RUN pnpm --filter @yajai/web-app build

FROM caddy:2.11.9-alpine
# non-root: the binary gets the effective right to bind 80/443, and data and config belong to `caddy`
RUN apk add --no-cache libcap && setcap cap_net_bind_service=+ep /usr/bin/caddy && apk del libcap \
  && addgroup -S caddy && adduser -S -G caddy -H -s /sbin/nologin caddy \
  && mkdir -p /data/caddy /config/caddy && chown -R caddy:caddy /data /config
COPY --from=build /app/apps/web-app/dist /srv
COPY deploy/Caddyfile /etc/caddy/Caddyfile
USER caddy
