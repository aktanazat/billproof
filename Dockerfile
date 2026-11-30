FROM node:24-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY scripts/copy-pdfjs.mjs scripts/
# The store outlives the layer, so a changed lockfile downloads only the packages that changed.
RUN --mount=type=cache,id=billproof-pnpm,target=/pnpm/store pnpm install --frozen-lockfile --store-dir /pnpm/store
COPY . .
RUN pnpm build

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 LEDGER_PATH=/data/ledger.db
# The ledger lives in /data; Next saves resized thumbnails under .next/cache, which the app user must be able to write.
RUN mkdir -p /data /app/.next/cache && chown node:node /data /app/.next/cache
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
USER node
EXPOSE 3000
CMD ["node", "server.js"]
