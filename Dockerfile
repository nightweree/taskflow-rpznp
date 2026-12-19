# Локальна розробка й перевірки: повні залежності, запуск від node, без root.
FROM node:22-alpine AS dev
WORKDIR /app
RUN chown node:node /app
COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node scripts/prepare-hooks.mjs ./scripts/prepare-hooks.mjs
USER node
RUN npm ci --no-audit --no-fund
COPY --chown=node:node . .
ARG GIT_SHA=dev
ENV GIT_SHA=$GIT_SHA
EXPOSE 3000
CMD ["npm", "start"]

# Production: лише prod-залежності й код, потрібний серверу та міграціям.
FROM node:22-alpine AS deps
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages ./packages
RUN npm ci --omit=dev --ignore-scripts

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY packages ./packages
COPY src ./src
COPY migrations ./migrations
COPY scripts/migrate.mjs scripts/docker-entrypoint.sh ./scripts/
RUN chmod +x scripts/docker-entrypoint.sh && chown -R node:node /app
ARG GIT_SHA=unknown
ENV GIT_SHA=$GIT_SHA
USER node
EXPOSE 3000
ENTRYPOINT ["./scripts/docker-entrypoint.sh"]
