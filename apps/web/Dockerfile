# Web image: the Angular build served by Caddy, which also forwards /api to the API service.
# Build from the repo root: docker build -f apps/web/Dockerfile .
FROM node:22-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NG_CLI_ANALYTICS=false
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter "@nova/web..."
RUN pnpm --filter "@nova/web..." build

FROM caddy:2.10-alpine
COPY apps/web/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /repo/apps/web/dist/browser /srv
EXPOSE 8080
