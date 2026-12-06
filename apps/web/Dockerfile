# syntax=docker/dockerfile:1
# Lily web (Next.js standalone). Build context is apps/web (not the repository root).
#   docker build -t lily-web apps/web
# See docs/deploy-web.md for the build arguments and the Coolify settings.

# ---- 1. dependencies -------------------------------------------------------------------------
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# ---- 2. build --------------------------------------------------------------------------------
FROM node:24-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

# NEXT_PUBLIC_* values are written into the browser code at build time, and next.config.ts reads
# API_BASE_URL while it builds (the /api forwarding rule is fixed then). None of these is a secret.
# Changing any of them means building the image again.
#   docker build -t lily-web --build-arg NEXT_PUBLIC_API_MODE=live --build-arg API_BASE_URL=https://api.example.com apps/web
ARG NEXT_PUBLIC_API_MODE=mock
ARG NEXT_PUBLIC_SITE_ENV=production
ARG API_BASE_URL=http://localhost:8010
ENV NEXT_PUBLIC_API_MODE=$NEXT_PUBLIC_API_MODE \
    NEXT_PUBLIC_SITE_ENV=$NEXT_PUBLIC_SITE_ENV \
    API_BASE_URL=$API_BASE_URL

COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# ---- 3. run ----------------------------------------------------------------------------------
FROM node:24-alpine AS run
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3010

# The standalone folder holds server.js and only the packages the app needs. Next does not copy
# .next/static or public into it, so they are copied beside it.
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
# The image optimiser keeps resized pictures here.
RUN mkdir -p .next/cache && chown node:node .next/cache

USER node
EXPOSE 3010

# The home page is static (it makes no call to the API), so this checks only the web server.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3010/ || exit 1

CMD ["node", "server.js"]
