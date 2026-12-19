# Build from the repo root: docker build -f apps/web/Dockerfile .
FROM node:22-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
# Next bakes the /api rewrite target in at build time, so the API's private address is a build argument.
ARG API_URL=http://api.railway.internal:4000
ENV API_URL=$API_URL
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter "@nova/web..."
RUN pnpm --filter "@nova/web..." build

FROM node:22-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /repo/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
