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
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out .
USER node
EXPOSE 4000
# The worker service overrides this with: node dist/worker.js
CMD ["node", "--enable-source-maps", "dist/main.js"]
