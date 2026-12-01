FROM node:22.23.5-bookworm-slim AS node-base
FROM golang:1.26.11-bookworm AS go-toolchain

FROM node-base AS build

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends build-essential python3 libvips-dev \
  && rm -rf /var/lib/apt/lists/*

COPY package.json yarn.lock ./
RUN yarn config set network-timeout 600000 -g \
  && yarn install --frozen-lockfile

COPY config ./config
COPY database ./database
COPY public ./public
COPY src ./src
COPY favicon.png jsconfig.json ./

ARG URL
ARG STRAPI_ADMIN_BACKEND_URL
ENV NODE_ENV=production
ENV URL=${URL}
ENV STRAPI_ADMIN_BACKEND_URL=${STRAPI_ADMIN_BACKEND_URL}
RUN yarn build


FROM node-base AS production-dependencies

WORKDIR /app

COPY package.json yarn.lock ./
RUN yarn config set network-timeout 600000 -g \
  && yarn install --frozen-lockfile --production=true \
  && yarn cache clean

# The prebuilt esbuild binaries embed older versions of the Go standard library.
# Mount Go and its CA bundle only for this build step.
RUN --mount=type=bind,from=go-toolchain,source=/usr/local/go,target=/usr/local/go \
    --mount=type=bind,from=go-toolchain,source=/etc/ssl/certs/ca-certificates.crt,target=/tmp/go-ca-certificates.crt \
    find node_modules -type f -path '*/@esbuild/linux-*/bin/esbuild' -exec sh -ec '\
  export SSL_CERT_FILE=/tmp/go-ca-certificates.crt GOTOOLCHAIN=local CGO_ENABLED=0; \
  export GOBIN=/tmp/patched-esbuild GOCACHE=/tmp/go-build-cache GOMODCACHE=/tmp/go-mod-cache; \
  for binary in "$@"; do \
    version=$(node -p "require(\"./\" + process.argv[1]).version" "$(dirname "$binary")/../package.json"); \
    /usr/local/go/bin/go install -ldflags="-s -w" "github.com/evanw/esbuild/cmd/esbuild@v$version"; \
    cp "$GOBIN/esbuild" "$binary"; \
    test "$("$binary" --version)" = "$version"; \
    /usr/local/go/bin/go version "$binary"; \
  done' sh {} + \
  && rm -rf /tmp/patched-esbuild /tmp/go-build-cache /tmp/go-mod-cache


FROM debian:bookworm-slim AS runtime

WORKDIR /app

RUN apt-get update \
  && apt-get upgrade -y \
  && apt-get install -y --no-install-recommends ca-certificates libatomic1 libstdc++6 libvips42 tini \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd --gid 1000 node \
  && useradd --uid 1000 --gid node --create-home node \
  && mkdir -p /app/.tmp \
  && chown node:node /app/.tmp

ENV NODE_ENV=production
ENV PATH=/app/node_modules/.bin:$PATH

COPY --from=node-base /usr/local/bin/node /usr/local/bin/node
COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json yarn.lock ./
COPY --from=build --chown=node:node /app/build ./build
COPY --chown=node:node config ./config
COPY --chown=node:node database ./database
COPY --chown=node:node public ./public
COPY --chown=node:node src ./src
COPY --chown=node:node favicon.png ./

USER node

EXPOSE 1337
CMD ["tini", "--", "node", "node_modules/@strapi/strapi/bin/strapi.js", "start"]
