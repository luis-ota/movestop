# syntax=docker/dockerfile:1

# --- build the static client -------------------------------------------------
FROM oven/bun:1.4.4-alpine AS build
WORKDIR /app

# Dependency layer first so source edits do not reinstall packages.
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY tsconfig.json tsconfig.server.json vite.config.ts index.html ./
COPY public ./public
COPY src ./src
COPY server ./server
ARG VITE_STRIPE_ENABLED=0
RUN bun run build
# Keep a build-generated, non-secret marker for offline release verification.
RUN bun -e 'const marker = process.env.VITE_STRIPE_ENABLED === "1" ? "true" : "false"; await Bun.write("/tmp/stripe-client-enabled.json", JSON.stringify({ enabled: marker === "true" }))'
# Strict server typecheck before packaging the runtime.
RUN bun run typecheck:server
# Bundle the server, Stripe SDK and PostgreSQL client.
# NODE_ENV must be defined at build time: Bun can fold it into the bundle.
RUN bun build server/index.ts --target=bun --define 'process.env.NODE_ENV="production"' --outdir=/tmp/server-check

# --- runtime: Bun executes TypeScript directly, no client node_modules needed -
FROM oven/bun:1.4.4-alpine AS runtime
WORKDIR /app
ARG VITE_STRIPE_ENABLED=0
COPY --from=build /tmp/stripe-client-enabled.json /app/stripe-client-enabled.json
LABEL org.movestop.client.stripe-enabled=$VITE_STRIPE_ENABLED

ENV NODE_ENV=production \
    PORT=8788

# Unprivileged runtime user. The server only needs read access to its files.
RUN addgroup -S -g 10001 app \
    && adduser -S -u 10001 -G app -H app

# Coolify's managed healthcheck shells out to curl; without it the check
# reports a false pass. Keep the layer before the build identity so the
# package install stays cached across releases.
RUN apk add --no-cache curl

# Build identity exposed by /healthz. The deploy workflow compares it with the
# commit it published instead of trusting a deployment status that can lag.
ARG GIT_COMMIT=unknown
ENV MOVESTOP_COMMIT=$GIT_COMMIT
LABEL org.movestop.commit=$GIT_COMMIT

COPY --from=build --chown=app:app /app/dist ./dist
COPY --from=build --chown=app:app /app/package.json ./package.json
COPY --from=build --chown=app:app /tmp/server-check/index.js ./server/index.js
COPY --from=build --chown=app:app /app/src/shared ./src/shared

USER app

EXPOSE 8788
STOPSIGNAL SIGTERM

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD curl -fsS -o /dev/null "http://127.0.0.1:${PORT:-8788}/healthz" || exit 1

CMD ["bun", "server/index.js"]
