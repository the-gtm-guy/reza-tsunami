# syntax=docker/dockerfile:1
# Production image for reza-tsunami (Next.js 15, App Router, Node 24).
# Runs fully in deterministic local mode with zero API keys. Candidate data is processed in
# memory only — the image needs no volume and writes nothing at runtime.
#
#   docker build -t reza-tsunami .
#   docker run --rm -p 3000:3000 --env-file .env reza-tsunami
#   curl -s http://localhost:3000/api/health

ARG NODE_VERSION=24

# 1) Full dependency install (dev deps are needed to build: TypeScript, Tailwind).
FROM node:${NODE_VERSION}-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# 2) Build.
FROM node:${NODE_VERSION}-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build && rm -rf .next/cache

# 3) Production-only dependencies (mammoth, jszip, pdf-parse are runtime deps for the audit/import).
FROM node:${NODE_VERSION}-slim AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

# 4) Runtime: non-root, only what `next start` needs.
FROM node:${NODE_VERSION}-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next ./.next
COPY --chown=node:node package.json next.config.mjs ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
# PORT is honored so Railway / Render / Fly.io can inject their own.
CMD ["sh", "-c", "exec node_modules/.bin/next start -H \"$HOSTNAME\" -p \"$PORT\""]
