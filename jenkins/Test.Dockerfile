FROM node:24-alpine
WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci

COPY apps/ apps/
COPY packages/ packages/
COPY tsconfig.json ./
COPY jenkins/smoke.mjs jenkins/smoke.mjs
