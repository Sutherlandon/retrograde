# The self-hosted image (docs: deploy/INSTALL.md, ADR-0030). The hosted service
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
# "optional" and "peer" are here for typescript, which React Router lists as an
# optional peer and the server never loads.
RUN npm ci --omit=dev --omit=optional --omit=peer

# Node and the C libraries it links to, and nothing else: no npm, no shell, no
# package manager. The server uses none of them, and they were every finding a
# scanner had against this image. apk removes the packages, so the package
# database a scanner reads stays true. alpine-release stays to say what it is.
FROM node:24-alpine AS base
RUN mkdir -p /mounts/branding /mounts/certs /mounts/app/public \
  && ln -s /branding /mounts/app/public/branding \
  && apk add --no-network --virtual .node-needs libstdc++ libgcc musl \
  && exec apk del --no-network alpine-baselayout apk-tools busybox musl-utils libc-utils

# Copied into an empty image, so what was removed is not left in a lower layer.
FROM scratch
COPY --from=base /lib /lib
COPY --from=base /usr/lib /usr/lib
COPY --from=base /etc /etc
COPY --from=base /usr/local/bin/node /usr/local/bin/node
COPY --from=base /mounts /
WORKDIR /app
COPY package.json ./
COPY deploy/retrograde.ts deploy/starter_env.ts deploy/server_build.ts deploy/rds-ca.pem ./deploy/
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=build /app/build ./build

ARG VERSION=dev
LABEL org.opencontainers.image.title="Retrograde" \
      org.opencontainers.image.version="$VERSION" \
      org.opencontainers.image.vendor="Sutherlandon LLC" \
      org.opencontainers.image.source="https://github.com/Sutherlandon/retrograde"

ENV NODE_ENV=production \
    SELF_HOSTED=true \
    RETROGRADE_VERSION=$VERSION

# By number, so Kubernetes can check it is not root. Files mounted at /branding
# are served at /branding/…
# Nothing in the image is writable to it, and nothing needs to be.
USER 1000:1000
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --start-interval=1s \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT || 3000}/healthcheck`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["node", "/app/deploy/retrograde.ts"]
CMD ["serve"]
