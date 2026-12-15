# syntax=docker/dockerfile:1

FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=3000

WORKDIR /app

# Zero dependencies: copy the server, the company dictionary and the static frontend.
# Ownership is fixed up so the unprivileged node user can read files that were checked
# out with restrictive permissions.
COPY . .
RUN mkdir -p public && chown -R node:node /app

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.mjs"]
