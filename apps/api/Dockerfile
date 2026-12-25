# API and timer worker share this image. Build from the repo root:
#   docker build -f apps/api/Dockerfile .
FROM node:22-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter "@nova/api..."
RUN pnpm --filter "@nova/api..." build
RUN pnpm --filter @nova/api deploy --legacy --prod /out

FROM node:22-slim
# pg_dump and pg_restore for the nightly backup. They must be at least as new as the Postgres server (18 on Railway).
ADD https://www.postgresql.org/media/keys/ACCC4CF8.asc /usr/share/keyrings/pgdg.asc
RUN chmod 644 /usr/share/keyrings/pgdg.asc \
  && . /etc/os-release \
  && echo "deb [signed-by=/usr/share/keyrings/pgdg.asc] http://apt.postgresql.org/pub/repos/apt ${VERSION_CODENAME}-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
  && apt-get update && apt-get install -y --no-install-recommends postgresql-client-18 \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out .
USER node
EXPOSE 4000
# The worker service overrides this with: node dist/worker.js
CMD ["node", "--enable-source-maps", "dist/main.js"]
