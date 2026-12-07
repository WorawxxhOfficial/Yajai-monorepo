# syntax=docker/dockerfile:1
# YaJai API (BRD 12.2). Build from the repo root: docker build -f services/api/Dockerfile .
# Runs TypeScript with tsx (a runtime dependency), as the non-root `node` user; migrations run on start.

FROM node:22.23.5-bookworm-slim AS deps
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && corepack prepare pnpm@11.24.0 --activate
WORKDIR /app
# every workspace manifest, so the frozen lockfile matches; only the API and its packages get installed
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web-app/package.json apps/web-app/
COPY apps/web-prototype/package.json apps/web-prototype/
COPY packages/contract/package.json packages/contract/
COPY packages/domain/package.json packages/domain/
COPY services/api/package.json services/api/
RUN pnpm install --frozen-lockfile --prod --filter @yajai/api...

FROM node:22.23.5-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app ./
COPY packages/contract/src packages/contract/src
COPY packages/domain/src packages/domain/src
COPY services/api/src services/api/src
COPY services/api/scripts services/api/scripts
COPY services/api/drizzle services/api/drizzle
COPY services/api/tsconfig.json services/api/
WORKDIR /app/services/api
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://localhost:3000/readyz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--import", "tsx", "src/main.ts"]
