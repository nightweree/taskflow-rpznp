FROM node:24-alpine

WORKDIR /app

RUN chown node:node /app

COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node scripts/prepare-hooks.mjs ./scripts/prepare-hooks.mjs

USER node

RUN npm ci --no-audit --no-fund

COPY --chown=node:node . .

ARG GIT_SHA=dev
ENV GIT_SHA=${GIT_SHA}

EXPOSE 3000

CMD ["npm", "start"]
