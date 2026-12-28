# The self-hosted image (docs: deploy/INSTALL.md, ADR-0029). The hosted service
# is built by Vercel and never uses this file.
#
#   docker build -t retrograde .
#
# The first two stages produce only JavaScript, so they run on the build
# machine's own architecture even when the image is for another one.

FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM --platform=$BUILDPLATFORM node:24-alpine AS production-dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Node without npm, corepack or yarn: the server never runs them, and their own
# dependencies are most of what a scanner reports against the stock image.
FROM node:24-alpine AS base
RUN rm -rf /usr/local/lib/node_modules /usr/local/include /usr/local/share/doc /opt/yarn-* \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg \
      /usr/local/bin/docker-entrypoint.sh \
  && mkdir -p /branding /certs

# Copied into an empty image, so what was removed is not left in a lower layer.
FROM scratch
COPY --from=base / /
WORKDIR /app
COPY package.json ./
COPY deploy/retrograde.ts deploy/starter_env.ts ./deploy/
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=build /app/build ./build
# Files mounted at /branding are served at /branding/…
RUN mkdir public && ln -s /branding public/branding

ARG VERSION=dev
LABEL org.opencontainers.image.title="Retrograde" \
      org.opencontainers.image.version="$VERSION" \
      org.opencontainers.image.vendor="Sutherlandon LLC" \
      org.opencontainers.image.source="https://github.com/Sutherlandon/retrograde"

ENV NODE_ENV=production \
    SELF_HOSTED=true \
    RETROGRADE_VERSION=$VERSION

# The image's "node" user, by number so Kubernetes can check it is not root.
# Nothing in the image is writable to it, and nothing needs to be.
USER 1000:1000
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --start-interval=1s \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT || 3000}/healthcheck`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["node", "/app/deploy/retrograde.ts"]
CMD ["serve"]
