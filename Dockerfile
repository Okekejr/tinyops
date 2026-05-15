FROM node:20-slim AS base
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate
WORKDIR /app

# ── Prune: extract only the packages @tinyops/api needs ──
FROM base AS pruner
WORKDIR /app
COPY . .
RUN npx turbo prune @tinyops/api --docker

# ── Install dependencies ──
FROM base AS deps
WORKDIR /app
COPY --from=pruner /app/out/json/ .
COPY --from=pruner /app/out/pnpm-lock.yaml ./pnpm-lock.yaml
COPY --from=pruner /app/out/pnpm-workspace.yaml ./pnpm-workspace.yaml
RUN pnpm install --frozen-lockfile --ignore-scripts

# ── Build ──
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/ .
COPY --from=pruner /app/out/full/ .
RUN pnpm turbo run build --filter=@tinyops/api

# ── Production runner ──
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production

COPY --from=builder /app/ .

EXPOSE 3001

WORKDIR /app/apps/api
CMD ["sh", "-c", "node dist/${ENTRY_POINT:-main}.js"]
