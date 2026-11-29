# syntax=docker/dockerfile:1
# Production image for the manager web app: a static Vite build served by nginx,
# which also proxies /api and /up to core-api so the browser stays same-origin
# (HttpOnly session cookie, CSRF Origin check, SSE). Build from the repository root:
#
#   docker build -f apps/manager-web/Dockerfile -t aeos-manager-web .

FROM docker.io/library/node:26-slim AS build
WORKDIR /repo
# Node 25+ no longer bundles corepack; install the pnpm version pinned in package.json.
RUN npm install -g pnpm@12.4.1

# Every workspace manifest is needed for a frozen, filtered install.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/manager-web/package.json apps/manager-web/
COPY packages/contracts/package.json packages/contracts/
COPY packages/standards/package.json packages/standards/
COPY packages/context-intelligence/package.json packages/context-intelligence/
COPY packages/execution/package.json packages/execution/
COPY packages/intelligence/package.json packages/intelligence/
COPY services/workflow-worker/package.json services/workflow-worker/
RUN pnpm install --frozen-lockfile --filter @aeos/manager-web

COPY apps/manager-web apps/manager-web
RUN pnpm --filter @aeos/manager-web build

FROM docker.io/library/nginx:1.29-alpine
COPY apps/manager-web/deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/manager-web/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=10s --timeout=3s --retries=5 CMD wget -q -O /dev/null http://127.0.0.1/healthz || exit 1
