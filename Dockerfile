# syntax=docker/dockerfile:1
# One build, two images. The web app and the background worker share the whole
# build stage — dependencies, prisma client, the Next build and the worker
# bundle — so `docker compose build` downloads and compiles everything once and
# only the last instruction differs.
#
# Needs about 1.5 GB of memory while `next build` runs.
#
# Order matters: the web stage is last, because compose builds the web service
# without a `target:` and Docker then takes the final stage. The worker service
# asks for its stage by name.
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
# The npm cache lives outside the layer, so a download that dies halfway is not
# thrown away: the next attempt continues instead of starting from zero. The
# retries matter on slow links, where one stalled socket used to fail the build.
RUN --mount=type=cache,target=/root/.npm \
    npm ci --no-audit --no-fund --prefer-offline --no-progress \
      --maxsockets=4 \
      --fetch-retries=8 --fetch-retry-mintimeout=20000 --fetch-retry-maxtimeout=180000 --fetch-timeout=900000
COPY . .
RUN npx prisma generate
RUN npx next build
RUN node scripts/build-worker.mjs

FROM node:24-bookworm-slim AS worker
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app ./
CMD ["node", "dist/worker.mjs"]

FROM node:24-bookworm-slim AS web
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app ./
EXPOSE 3000
# The web service applies migrations before it starts, so `up` is enough.
CMD ["sh", "-c", "npx prisma migrate deploy && npx next start -H 0.0.0.0 -p 3000"]
