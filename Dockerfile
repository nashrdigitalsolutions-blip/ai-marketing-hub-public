# AI Marketing Hub: one image for the web app, the worker and migrations.
#
#   docker compose -f infrastructure/docker-compose.yml --profile app up -d --build
#
# Configuration comes from the environment (the compose file passes the
# project's .env); nothing secret is baked into the image.

FROM node:20-bookworm-slim AS base
# Prisma's query engine needs OpenSSL; ca-certificates for HTTPS to Meta/Ollama.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS build
COPY . .
RUN npm ci --no-audit --no-fund \
  && npm run build \
  && npm cache clean --force

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app /app
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["npm", "start"]
